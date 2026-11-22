(* Game-state representation. *)
type t
type move = int * int

(* Game outcomes. *)
type game_result =
	| Ongoing
	| Victory of int
	| Draw

(* Board constants. *)
val purple : int
val blue : int
val no_cell : int

(* Game-state construction and access. *)
val create : unit -> t
val cell : int -> t -> int
val player : t -> int
val prohibited : t -> int

(* Recover a game state from its byte encoding; encode a gamestate to a byte encoding. *)
val encode_game_state : t -> bytes
val decode_game_state : bytes -> t -> unit

(* Board identity functions. *)
val is_purple : int -> t -> bool
val is_blue : int -> t -> bool
val is_empty : int -> t -> bool
val opposed : int -> int -> t -> bool
val same_side : int -> int -> t -> bool

(* Board logic. *)
val ul : int -> int
val ur : int -> int
val dl : int -> int
val dr : int -> int
val l : int -> int
val r : int -> int
val row : int -> int

(* Generate legal placements and capture choices. *)
val generate_moves : t -> move list

(* Apply a legal move to the game state. *)
val make_move : move -> t -> unit

(* Apply a null move to the game state. *)
val make_null_move : t -> unit

(* Win testing. *)
val five_at : int -> t -> bool
val has_five : int -> t -> bool
val game_result : t -> game_result