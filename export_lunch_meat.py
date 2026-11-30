#!/usr/bin/env python3
'''
Export Lunch Meat checkpoint tensors in PyTorch C-order, little-endian FP32.
'''

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch

def expected_shapes(cfg):
	if (cfg['input_planes'], cfg['board_rows'], cfg['board_columns']) != (8, 11, 10):
		raise ValueError('Expected 8x11x10 input')

	if cfg['feature_version'] != 'boku-valid-mask-v1':
		raise ValueError('Unsupported feature version')

	c, h, b = (int(cfg[k]) for k in ('channels', 'hidden_units', 'residual_blocks'))
	ks = tuple(cfg.get('kernel_sizes', (3, ) * b))
	if c < 1 or h < 1 or b < 0 or len(ks) != b or any(k not in (3, 5) for k in ks):
		raise ValueError('Invalid architecture')

	shapes = {'stem.weight': (c, 8, 1, 1), 'stem.bias': (c, )}
	for i, k in enumerate(ks):
		for j in (1, 2):
			prefix = f'blocks.{i}.depthwise{j}'
			shapes[prefix + '.weight'] = (c, 1, k, k)
			shapes[prefix + '.bias'] = (c, )
			prefix = f'blocks.{i}.pointwise{j}'
			shapes[prefix + '.weight'] = (c, c, 1, 1)
			shapes[prefix + '.bias'] = (c, )

	shapes.update({'hidden.weight': (h, c * 110), 'hidden.bias': (h, ), 'value_head.weight': (1, h), 'value_head.bias': (1, )})
	return shapes, ks

def export(checkpoint, output):
	payload = torch.load(checkpoint, map_location='cpu', weights_only=True)
	if payload.get('format') != 'lunch-meat-tdleaf-v1':
		raise ValueError('Unsupported checkpoint format')

	cfg = dict(payload['model_config'])
	shapes, ks = expected_shapes(cfg)
	cfg['kernel_sizes'] = list(ks)
	state = payload['model_state']
	if set(state) != set(shapes):
		raise ValueError(f'Unexpected/missing tensors: {set(state) ^ set(shapes)}')

	data = bytearray()
	records = []
	for name, shape in shapes.items():
		tensor = state[name].detach().cpu()
		if tuple(tensor.shape) != shape or tensor.dtype != torch.float32 or not torch.isfinite(tensor).all():
			raise ValueError(f'Unexpected shape, dtype, or non-finite values: {name}')

		array = np.ascontiguousarray(tensor.numpy(), dtype='<f4')
		raw = array.tobytes(order='C')
		records.append({'name': name, 'shape': list(shape), 'offset_bytes': len(data), 'offset_floats': len(data) // 4, 'count': array.size, 'size_bytes': len(raw)})
		data.extend(raw)

	output.mkdir(parents=True, exist_ok=True)
	binary = output / 'lunch_meat_weights.bin'
	binary.write_bytes(data)
	manifest = {'format':           'lunch-meat-fp32-v1',                                                                                                \
	            'source_checkpoint': checkpoint.name,                                                                                                    \
	            'episode':           int(payload['episode']),                                                                                            \
	            'model_config':      cfg,                                                                                                                \
	            'dtype':            'float32',                                                                                                           \
	            'byte_order':       'little',                                                                                                            \
	            'tensor_order':     'C (PyTorch logical order)',                                                                                         \
	            'parameter_count':   len(data) // 4,                                                                                                     \
	            'size_bytes':        len(data),                                                                                                          \
	            'sha256':            hashlib.sha256(data).hexdigest(),                                                                                   \
	            'note':             'Raw learned parameters only. Reconstruct board and hex masks from the architecture; apply masks during inference.', \
	            'tensors':           records                                                                                                             }

	(output / 'lunch_meat_weights.json').write_text(json.dumps(manifest, indent=2) + '\n')
																	#  Verify every serialized tensor against the checkpoint, including exact float bits.
	restored = np.fromfile(binary, dtype='<f4')
	for rec in records:
		a = restored[rec['offset_floats']:rec['offset_floats'] + rec['count']]
		b = np.ascontiguousarray(state[rec['name']].cpu().numpy(), dtype='<f4').reshape(-1)
		if not np.array_equal(a.view('<u4'), b.view('<u4')):
			raise AssertionError(f'Round-trip mismatch: {rec["name"]}')

	print(f'{len(records)} tensors; {len(data) // 4} float32 parameters; {len(data)} bytes; bit-exact round trip PASS')

if __name__ == '__main__':
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument('checkpoint', type=Path)
	parser.add_argument('--output', type=Path, default=Path('.'))
	args = parser.parse_args()
	export(args.checkpoint, args.output)
