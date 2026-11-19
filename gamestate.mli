(* Game-state representation. *)
type t

(* Board constants. *)
val no_cell : int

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
val in_row : int -> int -> int
val row : int -> int
val check_cell : int -> unit
