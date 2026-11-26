#!/usr/bin/env python3
'''
Train Lunch Meat by Boku self-play, Python alpha-beta, and TDLeaf(lambda).
'''

from __future__ import annotations

import argparse
import math
import random
import time
from dataclasses import dataclass

import numpy as np
import torch

from boku_cli_client import BokuCLI
from lunch_meat_tdleaf import (GAME_NAME, NETWORK_NAME, MAX_PLIES, GameTranscriptWriter, LunchMeatNetworkConfig, LunchMeatValueNetwork, NeuralAlphaBetaSearcher,
                               NeuralEvaluator, NeuralTDLeaf, SearchConfig, absolute_outcome, checkpoint_name, default_transcript_path, load_checkpoint,
                               neural_searched_value_and_grad, save_checkpoint, target_from_successor, terminal_value)

@dataclass(frozen=True)
class TrainConfig:
	episodes: int
	max_plies: int
	epsilon: float
	checkpoint_every: int
	verbose: bool
	show_board: bool

def train(cli: BokuCLI, evaluator: NeuralEvaluator, learner: NeuralTDLeaf, searcher: NeuralAlphaBetaSearcher, cfg: TrainConfig, checkpoint_out: str, \
          first_episode: int, transcript: GameTranscriptWriter) -> None:
	for episode in range(first_episode + 1, first_episode + cfg.episodes + 1):
		state = cli.startpos()
		start_state = state
		moves: list[str] = []
		exploration_plies: list[int] = []
		learner.reset_traces()
		outcome = 'cap-draw'
		abs_delta_sum = 0.0
		max_abs_delta = 0.0
		updates = 0
		start_nodes = searcher.nodes
		start_forwards = evaluator.forward_passes
		start_stats = cli.stats()
		start_clock = time.perf_counter()

		while len(moves) < cfg.max_plies:
			finished, verdict = cli.terminal(state)
			if finished:
				outcome = absolute_outcome(cli, state, str(verdict))
				break

			current_search = searcher.best_move_and_leaf(state)
			value, gradients = neural_searched_value_and_grad(evaluator, current_search)
			legal_moves = cli.legal_moves(state)
			if not legal_moves:
				raise RuntimeError('Nonterminal Boku state has no moves')

			explored = random.random() < cfg.epsilon
			move = random.choice(legal_moves) if explored else current_search.best_move
			if move is None:
				raise RuntimeError('Search returned no move')
			next_state = cli.apply_move(state, move)
			moves.append(move)
			if explored:
				exploration_plies.append(len(moves))
			if cfg.show_board:
				placement, capture = bytes.fromhex(move)
				print(f'episode={episode} ply={len(moves)} player={cli.side_to_move(state)} place={placement} capture={capture}')
				cli.draw(next_state)

			ended, next_verdict = cli.terminal(next_state)
			if ended:
				successor_value = terminal_value(str(next_verdict))
				outcome = absolute_outcome(cli, next_state, str(next_verdict))
			elif len(moves) == cfg.max_plies:						#  Training-only cap: not an official Boku draw.
				successor_value = 0.0
				outcome = 'cap-draw'
			else:
				next_search = searcher.best_move_and_leaf(next_state)
				successor_value = next_search.value

			target = target_from_successor(successor_value)
			delta = target - value
			if not all(math.isfinite(v) for v in (value, target, delta)):
				raise FloatingPointError(f'Nonfinite TD value: episode={episode} ply={len(moves)}')

			if not all(bool(torch.isfinite(grad).all()) for grad in gradients):
				raise FloatingPointError(f'Nonfinite gradient: episode={episode} ply={len(moves)}')

			learner.update(delta, gradients)
			if not all(bool(torch.isfinite(param).all()) for param in evaluator.model.parameters()):
				raise FloatingPointError(f'Nonfinite network parameter: episode={episode} ply={len(moves)}')

			abs_delta_sum += abs(delta)
			max_abs_delta = max(max_abs_delta, abs(delta))
			updates += 1
			if cfg.verbose:
				print(f'ep={episode} ply={len(moves)} move={move} value={value:+.5f} target={target:+.5f} delta={delta:+.5f}')

			state = next_state
			if ended:
				break

		elapsed = time.perf_counter() - start_clock
		mean_delta = abs_delta_sum / max(updates, 1)
		stats = cli.stats()
		calls = stats['cli_calls'] - start_stats['cli_calls']
		hits = stats['cache_hits'] - start_stats['cache_hits']
		nodes = searcher.nodes - start_nodes
		forwards = evaluator.forward_passes - start_forwards
		norm = evaluator.parameter_norm()
		if not math.isfinite(norm):
			raise FloatingPointError(f'Nonfinite parameter norm: episode={episode}')

		details = {'kind':           'self-play-neural-tdleaf', \
		           'game':            GAME_NAME,                \
		           'network':         NETWORK_NAME,             \
		           'plies':           len(moves),               \
		           'outcome':         outcome,                  \
		           'mean_abs_delta':  mean_delta,               \
		           'max_abs_delta':   max_abs_delta,            \
		           'parameter_norm':  norm,                     \
		           'search_depth':    searcher.cfg.depth,       \
		           'elapsed_seconds': elapsed,                  \
		           'search_nodes':    nodes,                    \
		           'cli_calls':       calls,                    \
		           'cache_hits':      hits,                     \
		           'neural_forwards': forwards,                 \
		           'cli':             stats                     }

		transcript.write_game({'episode':           episode,            \
		                       'start_state':       start_state,        \
		                       'moves':             moves,              \
		                       'final_state':       state,              \
		                       'plies':             len(moves),         \
		                       'outcome':           outcome,            \
		                       'mean_abs_delta':    mean_delta,         \
		                       'max_abs_delta':     max_abs_delta,      \
		                       'parameter_norm':    norm,               \
		                       'max_plies':         cfg.max_plies,      \
		                       'epsilon':           cfg.epsilon,        \
		                       'search_depth':      searcher.cfg.depth, \
		                       'exploration_plies': exploration_plies,  \
		                       'elapsed_seconds':   elapsed,            \
		                       'search_nodes':      nodes,              \
		                       'cli_calls':         calls,              \
		                       'cache_hits':        hits,               \
		                       'neural_forwards':   forwards}           )

		if episode % cfg.checkpoint_every == 0:
			save_checkpoint(checkpoint_name(checkpoint_out, episode), evaluator, episode, details)

		print(f'episode={episode:6d} plies={len(moves):3d} outcome={outcome:8s} |delta|={mean_delta:.6f} max|delta|={max_abs_delta:.6f} ||theta||={norm:.4f} nodes={nodes} calls={calls} hits={hits} forwards={forwards} seconds={elapsed:.2f} nodes_per_sec={nodes / max(elapsed, 1.0e-9):.1f}', flush=True)

	final_episode = first_episode + cfg.episodes
	save_checkpoint(checkpoint_out, evaluator, final_episode, {'kind':   'self-play-neural-tdleaf', \
	                                                           'game':    GAME_NAME,                \
	                                                           'network': NETWORK_NAME,             \
	                                                           'cli':     cli.stats()               })
	print(f'checkpoint={checkpoint_out}')

def build_parser() -> argparse.ArgumentParser:
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument('--cli', required=True, help='Native Boku OCaml CLI executable')
	parser.add_argument('--checkpoint-in', default='')
	parser.add_argument('--checkpoint-out', required=True)
	parser.add_argument('--transcript-out', default='')
	parser.add_argument('--no-transcript', action='store_true')
	parser.add_argument('--channels', type=int, default=32)
	parser.add_argument('--blocks', type=int, default=4)
	parser.add_argument('--hidden-units', type=int, default=64)
	parser.add_argument('--hex-kernels', default='', help='Optional per-block active taps, e.g. 7,7,19,19; default is narrow then wide')
	parser.add_argument('--depth', type=int, default=1)
	parser.add_argument('--episodes', type=int, default=200)
	parser.add_argument('--max-plies', type=int, default=MAX_PLIES)
	parser.add_argument('--lr', type=float, default=1.0e-4)
	parser.add_argument('--lam', type=float, default=0.7)
	parser.add_argument('--epsilon', type=float, default=0.05)
	parser.add_argument('--weight-decay', type=float, default=1.0e-6)
	parser.add_argument('--trace-clip', type=float, default=5.0)
	parser.add_argument('--grad-clip', type=float, default=1.0)
	parser.add_argument('--weight-clip', type=float, default=10.0)
	parser.add_argument('--checkpoint-every', type=int, default=1)
	parser.add_argument('--seed', type=int, default=1)
	parser.add_argument('--device', default='cpu')
	parser.add_argument('--torch-threads', type=int, default=1)
	parser.add_argument('--cache-entries', type=int, default=250_000)
	parser.add_argument('--feature-cache-entries', type=int, default=8_192)
	parser.add_argument('--no-shuffle', action='store_true')
	parser.add_argument('--no-tt', action='store_true')
	parser.add_argument('--verbose', action='store_true')
	parser.add_argument('--show-board', action='store_true')
	return parser

def main() -> None:
	args = build_parser().parse_args()
	if args.episodes < 1 or args.depth < 1 or args.checkpoint_every < 1:
		raise ValueError('Episodes, depth, and checkpoint interval must be positive')
	if not 1 <= args.max_plies <= MAX_PLIES:
		raise ValueError(f'--max-plies must lie in [1,{MAX_PLIES}]')
	if not 0.0 <= args.epsilon <= 1.0 or args.torch_threads < 1:
		raise ValueError('Bad exploration probability or PyTorch thread count')

	random.seed(args.seed)
	np.random.seed(args.seed)
	torch.manual_seed(args.seed)
	torch.set_num_threads(args.torch_threads)

	if args.checkpoint_in:
		if args.hex_kernels:
			raise ValueError('--hex-kernels cannot change an existing checkpoint architecture')
		model, first_episode, _ = load_checkpoint(args.checkpoint_in, device=args.device)
		print(f'resumed episode={first_episode} from={args.checkpoint_in}')
	else:
		sizes = None
		if args.hex_kernels:
			active_taps = tuple(int(part) for part in args.hex_kernels.split(','))
			if any(taps not in (7, 19) for taps in active_taps):
				raise ValueError('--hex-kernels entries must be 7 or 19')
			sizes = tuple(3 if taps == 7 else 5 for taps in active_taps)
		cfg = LunchMeatNetworkConfig(channels=args.channels, residual_blocks=args.blocks, hidden_units=args.hidden_units, kernel_sizes=sizes)
		model = LunchMeatValueNetwork(cfg)
		first_episode = 0
		print(f'new Lunch Meat network={cfg.to_dict()}')

	transcript_path = '' if args.no_transcript else (args.transcript_out or default_transcript_path(args.checkpoint_out))
	with BokuCLI(args.cli, cache_entries=args.cache_entries, feature_cache_entries=args.feature_cache_entries) as cli, GameTranscriptWriter(transcript_path) as transcript:
		start = cli.startpos()
		features = cli.interpret(start)
		if features.shape != (8, 11, 10) or not np.array_equal(features[5], model.board_mask.cpu().numpy()[0, 0]):
			raise RuntimeError('Boku CLI feature geometry does not match Lunch Meat')

		print(f'startpos={start} features={features.shape} mask_cells={int(features[5].sum())}')

		evaluator = NeuralEvaluator(cli, model, device=args.device)
		learner = NeuralTDLeaf(evaluator, learning_rate=args.lr, lam=args.lam, weight_decay=args.weight_decay, trace_clip=args.trace_clip, \
		                       grad_clip=args.grad_clip, weight_clip=args.weight_clip)

		searcher = NeuralAlphaBetaSearcher(cli, evaluator, SearchConfig(depth=args.depth, shuffle_moves=not args.no_shuffle, use_transposition_table=not args.no_tt))

		print(f'network_parameters={sum(p.numel() for p in model.parameters())} initial_value={evaluator.value(start):+.6f} transcript={transcript_path or "disabled"}')

		train(cli, evaluator, learner, searcher,                                                                              \
		      TrainConfig(args.episodes, args.max_plies, args.epsilon, args.checkpoint_every, args.verbose, args.show_board), \
		      args.checkpoint_out, first_episode, transcript)

if __name__ == '__main__':
	main()
