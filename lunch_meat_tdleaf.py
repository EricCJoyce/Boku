#!/usr/bin/env python3
'''
Boku / Lunch Meat: hexagonal value network, alpha-beta, and TDLeaf(lambda).

The OCaml CLI is authoritative for rules and feature extraction.
Network values are always from the side-to-move point of view.
Negamax and TDLeaf therefore negate successor values and use an alternating-sign eligibility trace.
'''

from __future__ import annotations

import json
import math
import random
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from boku_cli_client import BokuCLI, BOARD_COLUMNS, BOARD_ROWS, INPUT_PLANES

GAME_NAME = 'Boku'
NETWORK_NAME = 'Lunch Meat'
CHECKPOINT_FORMAT = 'lunch-meat-tdleaf-v1'
TRANSCRIPT_FORMAT = 'lunch-meat-game-v1'
FEATURE_VERSION = 'boku-valid-mask-v1'
MAX_PLIES = 512

#  Coordinates: x = column + 5 - min(row, 5), y = 10 - row.
#  Each cell sees L,R,UL,UR,DL,DR and itself. The two excluded corners are (dy=-1, dx=+1) and (dy=+1, dx=-1).
def make_hex_kernel(size: int) -> torch.Tensor:
	if size not in (3, 5):											#  Hexagonal disk on our axial (x, y) embedding: radius 1 or 2.
		raise ValueError('Hex kernels must be 3x3 (7 taps) or 5x5 (19 taps)')
	radius = size // 2
	mask = torch.zeros((1, 1, size, size), dtype=torch.float32)
	for dy in range(-radius, radius + 1):
		for dx in range(-radius, radius + 1):
			if max(abs(dx), abs(dy), abs(dx - dy)) <= radius:
				mask[0, 0, dy + radius, dx + radius] = 1.0
	assert int(mask.sum().item()) == (7 if size == 3 else 19)
	return mask

HEX_KERNEL = make_hex_kernel(3)
HEX_KERNEL_19 = make_hex_kernel(5)

def make_board_mask() -> torch.Tensor:
	mask = torch.zeros((1, 1, BOARD_ROWS, BOARD_COLUMNS), dtype=torch.float32)
	for row in range(11):
		length = 10 - abs(5 - row)
		start = 5 - min(row, 5)
		mask[0, 0, 10 - row, start:start + length] = 1.0
	if int(mask.sum().item()) != 80:
		raise AssertionError('Wrong Boku board geometry')
	return mask

#  Masked hexagonal depthwise convolution, with 7 or 19 active taps.
class HexDepthwiseConv(nn.Conv2d):
	def __init__(self, channels: int, kernel_size: int=3) -> None:
		mask = make_hex_kernel(kernel_size)
		super().__init__(channels, channels, kernel_size, padding=kernel_size // 2, groups=channels, bias=True)
		self.register_buffer('hex_mask', mask, persistent=False)

	def forward(self, x: torch.Tensor) -> torch.Tensor:
		return F.conv2d(x, self.weight * self.hex_mask, self.bias, padding=self.padding, groups=self.groups)

class HexResidualBlock(nn.Module):
	def __init__(self, channels: int, kernel_size: int=3) -> None:
		super().__init__()
		self.depthwise1 = HexDepthwiseConv(channels, kernel_size)
		self.pointwise1 = nn.Conv2d(channels, channels, 1, bias=True)
		self.depthwise2 = HexDepthwiseConv(channels, kernel_size)
		self.pointwise2 = nn.Conv2d(channels, channels, 1, bias=True)

	def forward(self, x: torch.Tensor, board_mask: torch.Tensor) -> torch.Tensor:
		residual = x
		x = F.relu(self.depthwise1(x)) * board_mask
		x = F.relu(self.pointwise1(x)) * board_mask
		x = F.relu(self.depthwise2(x)) * board_mask
		x = self.pointwise2(x) * board_mask
		return F.relu(x + residual) * board_mask

@dataclass(frozen=True)
class LunchMeatNetworkConfig:
	input_planes: int = INPUT_PLANES
	board_rows: int = BOARD_ROWS
	board_columns: int = BOARD_COLUMNS
	channels: int = 32
	residual_blocks: int = 4
	hidden_units: int = 64
	feature_version: str = FEATURE_VERSION
																	#  Each residual block uses this kernel size twice; 3 -> Hex-7, 5 -> Hex-19.
																	#  None selects the new default schedule: narrower blocks first, wider last.
	kernel_sizes: tuple[int, ...] | None = None

	def __post_init__(self) -> None:
		if self.kernel_sizes is None:
			narrow = (self.residual_blocks + 1) // 2
			sizes = (3,) * narrow + (5,) * (self.residual_blocks - narrow)
		else:
			sizes = tuple(self.kernel_sizes)
		object.__setattr__(self, 'kernel_sizes', sizes)
		self.validate()

	def validate(self) -> None:
		if (self.input_planes, self.board_rows, self.board_columns) != (8, 11, 10):
			raise ValueError('Lunch Meat requires 8x11x10 input')
		if self.channels < 1 or self.residual_blocks < 0 or self.hidden_units < 1:
			raise ValueError('Invalid Lunch Meat network dimensions')
		if self.feature_version != FEATURE_VERSION:
			raise ValueError(f'Unsupported features: {self.feature_version}')
		if len(self.kernel_sizes) != self.residual_blocks or any(
			size not in (3, 5) for size in self.kernel_sizes):
			raise ValueError('kernel_sizes must specify one 3 or 5 per residual block')

	def to_dict(self) -> dict[str, Any]:
		return asdict(self)

	@classmethod
	def from_dict(cls, payload: Mapping[str, Any]) -> 'LunchMeatNetworkConfig':
		data = dict(payload)
																	#  Old checkpoints preceded mixed kernels; preserve their all-Hex-7 layout.
		if 'kernel_sizes' not in data:
			data['kernel_sizes'] = (3,) * int(data.get('residual_blocks', 4))

		return cls(**data)

#  Output one tanh-bounded value per Boku position, from side to move.
class LunchMeatValueNetwork(nn.Module):
	def __init__(self, cfg: LunchMeatNetworkConfig|None=None) -> None:
		super().__init__()
		self.cfg = cfg or LunchMeatNetworkConfig()
		self.cfg.validate()
		c = self.cfg
		self.register_buffer('board_mask', make_board_mask(), persistent=False)
		self.stem = nn.Conv2d(c.input_planes, c.channels, 1, bias=True)
		self.blocks = nn.ModuleList(HexResidualBlock(c.channels, size) for size in c.kernel_sizes)
		self.hidden = nn.Linear(c.channels * c.board_rows * c.board_columns, c.hidden_units)
		self.value_head = nn.Linear(c.hidden_units, 1)
		self.reset_parameters()

	def reset_parameters(self) -> None:
		for module in self.modules():
			if isinstance(module, (nn.Conv2d, nn.Linear)):
				nn.init.kaiming_uniform_(module.weight, nonlinearity='relu')
				if module.bias is not None:
					nn.init.zeros_(module.bias)
																	#  The unused hex corners have exactly zero stored weights, too.
			if isinstance(module, HexDepthwiseConv):
				with torch.no_grad():
					module.weight.mul_(module.hex_mask)

		nn.init.uniform_(self.value_head.weight, -1.0e-3, 1.0e-3)
		nn.init.zeros_(self.value_head.bias)

	def forward(self, features: torch.Tensor) -> torch.Tensor:
		if features.ndim == 3:
			features = features.unsqueeze(0)
		expected = (self.cfg.input_planes, self.cfg.board_rows, self.cfg.board_columns)
		if features.ndim != 4 or tuple(features.shape[1:]) != expected:
			raise ValueError(f'Expected [batch,{expected}], got {tuple(features.shape)}')
		mask = self.board_mask
		x = F.relu(self.stem(features * mask)) * mask
		for block in self.blocks:
			x = block(x, mask)
		x = torch.flatten(x, start_dim=1)
		x = F.relu(self.hidden(x))
		return torch.tanh(self.value_head(x)).squeeze(-1)

class NeuralEvaluator:
	def __init__(self, cli: BokuCLI, model: LunchMeatValueNetwork, *, device: str='cpu') -> None:
		self.cli = cli
		self.device = torch.device(device)
		self.model = model.to(self.device)
		self.model.eval()
		self.forward_passes = 0										#  Actual neural forward passes, including gradients.

	def _value_tensor(self, state: str) -> torch.Tensor:
		features = torch.from_numpy(self.cli.interpret(state)).unsqueeze(0).to(
			self.device, dtype=torch.float32)
		value = self.model(features).reshape(())
		self.forward_passes += 1
		return value

	def value(self, state: str) -> float:
		with torch.no_grad():
			return float(self._value_tensor(state).item())

	def value_and_grad_params(self, state: str) -> tuple[float, list[torch.Tensor]]:
		self.model.zero_grad(set_to_none=True)
		value = self._value_tensor(state)
		value.backward()
		gradients = [parameter.grad.detach().clone() if parameter.grad is not None else torch.zeros_like(parameter) for parameter in self.model.parameters()]
		return float(value.detach().item()), gradients

	def root_value_and_grad_from_leaf(self, leaf: str, depth: int) -> tuple[float, list[torch.Tensor]]:
		value, gradients = self.value_and_grad_params(leaf)
		if depth & 1:
			return -value, [-grad for grad in gradients]
		return value, gradients

	def zero_gradients(self) -> list[torch.Tensor]:
		return [torch.zeros_like(parameter) for parameter in self.model.parameters()]

	def parameter_norm(self) -> float:
		with torch.no_grad():
			return math.sqrt(sum(float(parameter.double().square().sum().item()) for parameter in self.model.parameters()))


@dataclass(frozen=True)
class SearchConfig:
	depth: int = 1
	shuffle_moves: bool = True
	use_transposition_table: bool = True

@dataclass
class SearchResult:
	value: float
	best_move: str | None
	leaf_state: str
	leaf_depth: int
	leaf_terminal: bool

def terminal_value(result: str) -> float:
	if result == 'win':
		return 1.0
	if result == 'loss':
		return -1.0
	if result == 'draw':
		return 0.0
	raise ValueError(f'Unknown terminal result: {result!r}')

#  Correctness-first Python negamax: no dependence on C++ search.
class NeuralAlphaBetaSearcher:
	def __init__(self, cli: BokuCLI, evaluator: NeuralEvaluator, cfg: SearchConfig) -> None:
		if cfg.depth < 1:
			raise ValueError('Search depth must be >= 1')
		self.cli = cli
		self.evaluator = evaluator
		self.cfg = cfg
		self.nodes = 0
		self._tt: dict[tuple[str, int], SearchResult] = {}

	#  TDLeaf updates weights between root searches; never reuse stale values.
	def best_move_and_leaf(self, state: str) -> SearchResult:
		self._tt.clear()
		result = self._negamax(state, self.cfg.depth, -math.inf, math.inf)
		if result.best_move is None:
			raise RuntimeError('No move returned for a nonterminal Boku root')
		return result

	def _negamax(self, state: str, depth: int, alpha: float, beta: float) -> SearchResult:
		self.nodes += 1
		key = (state, depth)
		if self.cfg.use_transposition_table and key in self._tt:
			return self._tt[key]

		finished, result_name = self.cli.terminal(state)
		if finished:
			result = SearchResult(terminal_value(str(result_name)), None, state, 0, True)
			if self.cfg.use_transposition_table:
				self._tt[key] = result
			return result
		if depth == 0:
			result = SearchResult(self.evaluator.value(state), None, state, 0, False)
			if self.cfg.use_transposition_table:
				self._tt[key] = result
			return result

		original_alpha = alpha
		moves = self.cli.legal_moves(state)
		if not moves:
			raise RuntimeError('Nonterminal Boku position has no legal moves')
		if self.cfg.shuffle_moves:
			random.shuffle(moves)

		best = SearchResult(-math.inf, None, state, 0, False)
		cutoff = False
		for move in moves:
			child = self.cli.apply_move(state, move)
			response = self._negamax(child, depth - 1, -beta, -alpha)
			value = -response.value
			if value > best.value:
				best = SearchResult(value, move, response.leaf_state, response.leaf_depth + 1, response.leaf_terminal)
			alpha = max(alpha, value)
			if alpha >= beta:
				cutoff = True
				break
																	#  Cache only exact scores. A fail-low value can be an upper bound even without a cutoff
																	#  at THIS node (a child may have cut off).
		if self.cfg.use_transposition_table and not cutoff and original_alpha < best.value < beta:
			self._tt[key] = best
		return best

#  Alternating-perspective TDLeaf(lambda) update.
class NeuralTDLeaf:
	def __init__(self, evaluator: NeuralEvaluator, *, learning_rate: float, lam: float, weight_decay: float=1.0e-6, trace_clip: float=5.0, \
	             grad_clip: float=1.0, weight_clip: float=10.0) -> None:
		if learning_rate <= 0.0 or not 0.0 <= lam <= 1.0:
			raise ValueError('Invalid learning rate or lambda')
		self.evaluator = evaluator
		self.learning_rate = float(learning_rate)
		self.lam = float(lam)
		self.weight_decay = float(weight_decay)
		self.trace_clip = float(trace_clip)
		self.grad_clip = float(grad_clip)
		self.weight_clip = float(weight_clip)
		self.traces = evaluator.zero_gradients()

	def reset_traces(self) -> None:
		for trace in self.traces:
			trace.zero_()

	def update(self, delta: float, grads: Sequence[torch.Tensor]) -> None:
		parameters = list(self.evaluator.model.parameters())
		if len(parameters) != len(grads):
			raise ValueError('Gradient count mismatch')
		with torch.no_grad():
			for parameter, trace, grad in zip(parameters, self.traces, grads):
				trace.mul_(-self.lam).add_(torch.clamp(grad, -self.grad_clip, self.grad_clip))
				trace.clamp_(-self.trace_clip, self.trace_clip)
				parameter.add_(trace, alpha=self.learning_rate * float(delta))
				if self.weight_decay:
					parameter.mul_(1.0 - self.learning_rate * self.weight_decay)
				parameter.clamp_(-self.weight_clip, self.weight_clip)

def neural_searched_value_and_grad(evaluator: NeuralEvaluator,
		result: SearchResult) -> tuple[float, list[torch.Tensor]]:
	if result.leaf_terminal:
		return float(result.value), evaluator.zero_gradients()
	_, gradients = evaluator.root_value_and_grad_from_leaf(result.leaf_state, result.leaf_depth)
	return float(result.value), gradients

def target_from_successor(successor_value: float) -> float:
	return -float(successor_value)

#  Translate a terminal side-to-move verdict into a named winner.
def absolute_outcome(cli: BokuCLI, state: str, result: str) -> str:
	if result == 'draw':
		return 'draw'
	if result not in ('win', 'loss'):
		raise ValueError(f'Unknown terminal result {result!r}')
	stm = cli.side_to_move(state)
	if result == 'win':
		return stm
	return 'blue' if stm == 'purple' else 'purple'

class GameTranscriptWriter:
	def __init__(self, path: str) -> None:
		self.path = str(path)
		self._handle = None
		if self.path:
			target = Path(self.path)
			target.parent.mkdir(parents=True, exist_ok=True)
			self._handle = target.open('a', encoding='utf-8', buffering=1)

	def write_game(self, payload: Mapping[str, Any]) -> None:
		if self._handle is not None:
			record = dict(payload)
			record.setdefault('format', TRANSCRIPT_FORMAT)
			self._handle.write(json.dumps(record, separators=(',', ':')) + '\n')
			self._handle.flush()

	def close(self) -> None:
		if self._handle is not None:
			self._handle.close()
			self._handle = None

	def __enter__(self) -> 'GameTranscriptWriter':
		return self

	def __exit__(self, *_: Any) -> None:
		self.close()

def checkpoint_name(path: str, episode: int) -> str:
	target = Path(path)
	return str(target.with_name(f'{target.stem}-{episode}{target.suffix or ".pt"}'))

def default_transcript_path(checkpoint: str) -> str:
	target = Path(checkpoint)
	return str(target.with_name(f'{target.stem}-games.jsonl'))

def save_checkpoint(path: str, evaluator: NeuralEvaluator, episode: int, extra: Mapping[str, Any]|None = None) -> None:
	target = Path(path)
	target.parent.mkdir(parents=True, exist_ok=True)
	payload = {'format':       CHECKPOINT_FORMAT,             \
	           'episode':      int(episode),                  \
	           'model_config': evaluator.model.cfg.to_dict(), \
	           'model_state':  evaluator.model.state_dict(),  \
	           'extra':        dict(extra or {})              }
	temporary = target.with_name(target.name + '.tmp')
	torch.save(payload, temporary)
	temporary.replace(target)

def load_checkpoint(path: str, *, device: str = 'cpu') -> tuple[LunchMeatValueNetwork, int, dict[str, Any]]:
	payload = torch.load(path, map_location=device, weights_only=False)
	if not isinstance(payload, dict) or payload.get('format') != CHECKPOINT_FORMAT:
		raise ValueError('Unsupported Lunch Meat checkpoint')

	cfg = LunchMeatNetworkConfig.from_dict(payload['model_config'])
	model = LunchMeatValueNetwork(cfg)
	model.load_state_dict(payload['model_state'], strict=True)

	return model, int(payload['episode']), dict(payload.get('extra', {}))
