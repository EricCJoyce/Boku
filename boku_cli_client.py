#!/usr/bin/env python3
'''
Persistent text-protocol client for the native OCaml Boku CLI.

The OCaml process is stateful, while this adapter exposes the state-in/state-out interface expected by the Python alpha-beta search and TDLeaf trainer.

States: 82 bytes / 164 hexadecimal characters.
Moves:  2 bytes (placement, capture), where 255 means no capture.
Inputs: 8 x 11 x 10 binary float32 features, evaluated for side to move unless an explicit friendly player is supplied.
'''

from __future__ import annotations

import atexit
import os
import subprocess
import tempfile
from collections import OrderedDict
from typing import Any, Sequence

import numpy as np

STATE_BYTES = 82
MOVE_BYTES = 2
INPUT_PLANES = 8
BOARD_ROWS = 11
BOARD_COLUMNS = 10
FEATURE_COUNT = INPUT_PLANES * BOARD_ROWS * BOARD_COLUMNS

class _LRU:
	def __init__(self, capacity: int) -> None:
		self.capacity = max(0, int(capacity))
		self.data: OrderedDict[Any, Any] = OrderedDict()

	def get(self, key: Any) -> tuple[bool, Any]:
		if key not in self.data:
			return False, None
		value = self.data.pop(key)
		self.data[key] = value
		return True, value

	def put(self, key: Any, value: Any) -> None:
		if self.capacity == 0:
			return
		if key in self.data:
			del self.data[key]
		self.data[key] = value
		while len(self.data) > self.capacity:
			self.data.popitem(last=False)

	def __len__(self) -> int:
		return len(self.data)


#  Use the authoritative OCaml rules through one persistent subprocess.
class BokuCLI:
	def __init__(self, executable: str|os.PathLike[str]|Sequence[str], *, cache_entries: int=250_000, feature_cache_entries: int=8_192) -> None:
		if isinstance(executable, (str, os.PathLike)):
			self.command = [os.fspath(executable)]
		else:
			self.command = [str(part) for part in executable]
		if not self.command:
			raise ValueError('Empty CLI command')
		self._process: subprocess.Popen[str] | None = None
		self._stderr = tempfile.TemporaryFile(mode='w+t', encoding='utf-8')
		self._cache = _LRU(cache_entries)
		self._feature_cache = _LRU(feature_cache_entries)
		self.calls = 0
		self.cache_hits = 0
		self.process_starts = 0
		atexit.register(self.close)

	@staticmethod
	def validate_state(state: str) -> str:
		state = str(state).strip().lower()
		if len(state) != 2 * STATE_BYTES:
			raise ValueError(f'Expected {2 * STATE_BYTES} state hex digits, got {len(state)}')
		try:
			data = bytes.fromhex(state)
		except ValueError as exc:
			raise ValueError('Invalid state hexadecimal') from exc
		if len(data) != STATE_BYTES or data[80] not in (1, 2):
			raise ValueError('Invalid Boku side to move')
		return state

	@staticmethod
	def validate_move(move: str) -> str:
		move = str(move).strip().lower()
		if len(move) != 2 * MOVE_BYTES:
			raise ValueError('Expected four hexadecimal digits for a Boku move')
		try:
			placement, capture = bytes.fromhex(move)
		except ValueError as exc:
			raise ValueError('Invalid move hexadecimal') from exc
		if len(bytes.fromhex(move)) != MOVE_BYTES or placement >= 80 or (capture >= 80 and capture != 255):
			raise ValueError('Boku move cell out of range')
		return move

	def start(self) -> None:
		if self._process is not None:
			return

		self._process = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._stderr, text=True, bufsize=1)
		self.process_starts += 1

	def _stderr_text(self) -> str:
		self._stderr.flush()
		self._stderr.seek(0)
		result = self._stderr.read()
		self._stderr.seek(0, 2)
		return result

	#  Send one command and receive exactly one stdout line.
	def request(self, command: str) -> str:
		if '\n' in command or '\r' in command:
			raise ValueError('CLI command must be one line')

		self.start()
		proc = self._process
		assert proc is not None and proc.stdin is not None and proc.stdout is not None
		if proc.poll() is not None:
			raise RuntimeError(f'Boku CLI exited {proc.returncode}: {self._stderr_text()}')
		try:
			proc.stdin.write(command + '\n')
			proc.stdin.flush()
		except (BrokenPipeError, OSError) as exc:
			raise RuntimeError(f'Boku CLI write failed: {exc}; {self._stderr_text()}') from exc

		line = proc.stdout.readline()
		if not line:
			raise RuntimeError(f'No response to {command!r}: {self._stderr_text()}')
		self.calls += 1
		response = line.rstrip('\n')
		if response.startswith('error '):
			raise RuntimeError(f'Boku CLI rejected {command!r}: {response}')
		return response

	def _expect_ok(self, command: str) -> None:
		response = self.request(command)
		if response != 'ok':
			raise RuntimeError(f'Expected ok for {command!r}, got {response!r}')

	def _load(self, state: str) -> None:
		self._expect_ok(f'load {state}')

	def _cached(self, key: Any, operation: Any) -> Any:
		found, value = self._cache.get(key)
		if found:
			self.cache_hits += 1
			return value
		value = operation()
		self._cache.put(key, value)
		return value

	def startpos(self) -> str:
		self._expect_ok('new')
		return self.validate_state(self.request('state'))

	def side_to_move(self, state: str) -> str:
		state = self.validate_state(state)
		return 'purple' if int(state[160:162], 16) == 1 else 'blue'

	def terminal(self, state: str) -> tuple[bool, str|None]:
		state = self.validate_state(state)

		def run() -> tuple[bool, str | None]:
			self._load(state)
			result = self.request('result')
			if result == 'ongoing':
				return False, None
			if result == 'draw':
				return True, 'draw'
			if result in ('purple', 'blue'):
				return True, 'win' if result == self.side_to_move(state) else 'loss'
			raise RuntimeError(f'Unknown Boku terminal response: {result!r}')

		return self._cached(('terminal', state), run)

	def legal_moves(self, state: str) -> list[str]:
		state = self.validate_state(state)

		def run() -> tuple[str, ...]:
			self._load(state)
			parts = self.request('moves').split()
			if not parts:
				raise RuntimeError('Missing Boku move count')
			try:
				count = int(parts[0])
			except ValueError as exc:
				raise RuntimeError('Invalid Boku move count') from exc
			if count < 0 or len(parts) - 1 != count:
				raise RuntimeError('Boku move count does not match response')

			moves = []
			for item in parts[1:]:
				try:
					placement_text, capture_text = item.split(':')
					placement, capture = int(placement_text), int(capture_text)
					if not 0 <= placement < 80 or not (0 <= capture < 80 or capture == 255):
						raise ValueError('Invalid Boku move cell')
				except ValueError as exc:
					raise RuntimeError(f'Invalid Boku move entry: {item!r}') from exc
				moves.append(bytes((placement, capture)).hex())

			if len(set(moves)) != len(moves):
				raise RuntimeError('Duplicate Boku legal move')
			return tuple(moves)

		return list(self._cached(('legal_moves', state), run))

	def apply_move(self, state: str, move: str) -> str:
		state = self.validate_state(state)
		move = self.validate_move(move)

		def run() -> str:
			placement, capture = bytes.fromhex(move)
			self._load(state)
			self._expect_ok(f'play {placement} {capture}')
			child = self.validate_state(self.request('state'))
			if self.side_to_move(child) == self.side_to_move(state):
				raise RuntimeError('Boku CLI failed to change side to move')
			return child

		return self._cached(('apply_move', state, move), run)

	def interpret(self, state: str, friendly: str|None=None) -> np.ndarray:
		state = self.validate_state(state)
		if friendly is None:
			friendly = self.side_to_move(state)
		if friendly not in ('purple', 'blue'):
			raise ValueError(f'Invalid Boku evaluation perspective: {friendly!r}')
		key = (state, friendly)
		found, features = self._feature_cache.get(key)
		if found:
			self.cache_hits += 1
			return features
		self._load(state)
		bits = self.request(f'features {friendly}')
		if len(bits) != FEATURE_COUNT or not set(bits) <= {'0', '1'}:
			raise RuntimeError('Invalid Boku feature vector (expected 880 binary digits)')
		features = (np.frombuffer(bits.encode('ascii'), dtype=np.uint8) - ord('0')).astype(np.float32)
		features = features.reshape(INPUT_PLANES, BOARD_ROWS, BOARD_COLUMNS)
		self._feature_cache.put(key, features)
		return features

	#  Print the board that OCaml draws to stderr.
	def draw(self, state: str) -> None:
		state = self.validate_state(state)
		self._load(state)
		self._stderr.flush()
		self._stderr.seek(0, 2)
		begin = self._stderr.tell()
		self._expect_ok('draw')
		self._stderr.flush()
		self._stderr.seek(begin)
		print(self._stderr.read(), end='')
		self._stderr.seek(0, 2)

	def stats(self) -> dict[str, int]:
		return {'cli_calls':             self.calls,             \
		        'cache_hits':            self.cache_hits,        \
		        'process_starts':        self.process_starts,    \
		        'cache_entries':         len(self._cache),       \
		        'feature_cache_entries': len(self._feature_cache)}

	def close(self) -> None:
		proc = self._process
		self._process = None
		if proc is not None:
			if proc.poll() is None and proc.stdin is not None:
				try:
					proc.stdin.write('quit\n')
					proc.stdin.flush()
				except (BrokenPipeError, OSError):
					pass
			try:
				proc.wait(timeout=0.5)
			except subprocess.TimeoutExpired:
				proc.terminate()
				try:
					proc.wait(timeout=0.5)
				except subprocess.TimeoutExpired:
					proc.kill()
					proc.wait()
			for stream in (proc.stdin, proc.stdout):
				if stream is not None:
					stream.close()
		if not self._stderr.closed:
			self._stderr.close()

	def __enter__(self) -> 'BokuCLI':
		self.start()
		return self

	def __exit__(self, *_: Any) -> None:
		self.close()
