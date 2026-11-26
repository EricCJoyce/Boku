#!/usr/bin/env python3
'''
Replay Boku TDLeaf transcripts and validate the trained PyTorch checkpoint.

Native C++/Eigen numerical-parity validation belongs to the later deployment stage; this checks the existing OCaml rules, transcript, and PyTorch contract.
'''

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch

from boku_cli_client import BokuCLI
from lunch_meat_tdleaf import (TRANSCRIPT_FORMAT, NeuralEvaluator, absolute_outcome, load_checkpoint)

def validate(cli: BokuCLI, evaluator: NeuralEvaluator, games_path: Path, *, max_games: int = 0) -> tuple[int, int]:
	games = 0
	positions = 0
	with games_path.open(encoding='utf-8') as handle:
		for line_number, line in enumerate(handle, 1):
			if not line.strip():
				continue

			record = json.loads(line)
			if record.get('format') != TRANSCRIPT_FORMAT:
				raise ValueError(f'Line {line_number}: wrong transcript format')

			state = cli.validate_state(record['start_state'])
			if state != cli.startpos():
				raise AssertionError(f'Line {line_number}: unexpected initial position')

			moves = record['moves']
			if len(moves) != int(record['plies']):
				raise AssertionError(f'Line {line_number}: ply count mismatch')

			for move in moves:
				finished, _ = cli.terminal(state)
				if finished or move not in cli.legal_moves(state):
					raise AssertionError(f'Line {line_number}: illegal move {move}')

				features = cli.interpret(state)
				if features.shape != (8, 11, 10) or not np.array_equal(features[5],
						evaluator.model.board_mask.cpu().numpy()[0, 0]):
					raise AssertionError(f'Line {line_number}: feature geometry mismatch')

				value = evaluator.value(state)
				if not np.isfinite(value) or abs(value) > 1.0:
					raise AssertionError(f'Line {line_number}: invalid network value')

				previous_side = cli.side_to_move(state)
				state = cli.apply_move(state, move)
				if cli.side_to_move(state) == previous_side:
					raise AssertionError(f'Line {line_number}: side did not alternate')
				positions += 1

			if state != cli.validate_state(record['final_state']):
				raise AssertionError(f'Line {line_number}: final state mismatch')

			finished, result = cli.terminal(state)
			outcome = record['outcome']
			if outcome == 'cap-draw':
				if finished or len(moves) != int(record['max_plies']):
					raise AssertionError(f'Line {line_number}: invalid training-cap draw')
			elif not finished or absolute_outcome(cli, state, str(result)) != outcome:
				raise AssertionError(f'Line {line_number}: incorrect winner/draw')

			games += 1
			if 0 < max_games <= games:
				break

	if games == 0:
		raise ValueError('No transcript games found')

	return games, positions

def main() -> None:
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument('--cli', required=True)
	parser.add_argument('--checkpoint', type=Path, required=True)
	parser.add_argument('--games', type=Path, required=True)
	parser.add_argument('--max-games', type=int, default=0)
	parser.add_argument('--device', default='cpu')
	args = parser.parse_args()
	if args.max_games < 0:
		raise ValueError('--max-games must be nonnegative')

	torch.set_num_threads(1)
	model, episode, _ = load_checkpoint(str(args.checkpoint), device=args.device)
	with BokuCLI(args.cli) as cli:
		evaluator = NeuralEvaluator(cli, model, device=args.device)
		games, moves = validate(cli, evaluator, args.games, max_games=args.max_games)
		print(f'checkpoint_episode={episode} games={games} moves={moves} parameters={sum(p.numel() for p in model.parameters())} cli_calls={cli.calls} RESULT=PASS')

if __name__ == '__main__':
	main()
