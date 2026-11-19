(* Boku: persistent, explicitly encoded game state.
   This module deliberately contains no move-generation or capture logic. *)

type t =                                                            (* Continuous array of bytes. *)
	{
		data : bytes;
	}

let cell_count = 80                                                 (* Number of cells on the board. *)
let state_size = 82                                                 (* Number of bytes needed to represent a game state. *)

let off_player = 80                                                 (* Offset to the side-to-move byte. *)
let off_prohibited = 81                                             (* Offset to the forbidden index byte. *)

let empty = 0                                                       (* Unoccupied cell. *)
let purple = 1                                                      (* Cell occupied by Purple. *)
let blue = 2                                                        (* Cell occupied by Blue. *)
let no_cell = 255                                                   (* Indication that there is currently no prohibited cell. *)

(* INDICES
r10           75  76  77  78  79                          dl  -6, dr -5
r9          69  70  71  72  73  74          ul +5, ur  +6 dl  -7, dr -6
r8        62  63  64  65  66  67  68        ul +6, ur  +7 dl  -8, dr -7
r7      54  55  56  57  58  59  60  61      ul +7, ur  +8 dl  -9, dr -8
r6    45  46  47  48  49  50  51  52  53    ul +8, ur  +9 dl -10, dr -9
r5  35  36  37  38  39  40  41  42  43  44  ul +9, ur +10 dl -10, dr -9
r4    26  27  28  29  30  31  32  33  34    ul +9, ur +10 dl  -9, dr -8
r3      18  19  20  21  22  23  24  25      ul +8, ur  +9 dl  -8, dr -7
r2        11  12  13  14  15  16  17        ul +7, ur  +8 dl  -7, dr -6
r1           5   6   7   8   9  10          ul +6, ur  +7 dl  -6, dr -5
r0             0   1   2   3   4            ul +5, ur  +6             *)

(* Get the byte at "i" in given game state "gs". *)
let get_u8 gs i =
	Char.code (Bytes.get gs.data i)

(* Set the byte at "i" in given game state "gs". *)
let set_u8 gs i v =
	if v < 0 || v > 255 then
		invalid_arg "Gamestate: byte out of range";
	Bytes.set gs.data i (Char.chr v)

(* Check index bounds. *)
let check_cell i =
	if i < 0 || i >= cell_count then
		invalid_arg "Gamestate: cell index out of range"

(* Return the zero-indexed row containing cell "i". *)
let row i =
	if i < 0 || i >= cell_count then
		invalid_arg "GameState: invalid index";
	if i < 5 then 0
	else if i < 11 then 1
	else if i < 18 then 2
	else if i < 26 then 3
	else if i < 35 then 4
	else if i < 45 then 5
	else if i < 54 then 6
	else if i < 62 then 7
	else if i < 69 then 8
	else if i < 75 then 9
	else 10

(* Return cell "i" if it belongs to row "ri", or no_cell. *)
let in_row i ri =
	if i >= 0 && i < cell_count && row i = ri then i
	else no_cell




(* Fill in here. *)




(* Board identities *******************************************************************************)

(* Return true if cell "i" contains a Purple stone. *)
let is_purple i gs =
	check_cell i;
	get_u8 gs i = purple

(* Return true if cell "i" contains a Blue stone. *)
let is_blue i gs =
	check_cell i;
	get_u8 gs i = blue

(* Return true if cell "i" is empty. *)
let is_empty i gs =
	check_cell i;
	get_u8 gs i = empty

(* Return true if cells "i" and "j" contain opposing stones. *)
let opposed i j gs =
	(is_purple i gs && is_blue j gs) || (is_blue i gs && is_purple j gs)

(* Return true if cells "i" and "j" contain stones belonging to the same team. *)
let same_side i j gs =
	(is_purple i gs && is_purple j gs) || (is_blue i gs && is_blue j gs)

(* Board logic ************************************************************************************)

(* Return the cell up and to the left, or no_cell. *)
let ul i =
	check_cell i;
	let ri = row i in
	if ri = 10 then no_cell
	else
		let j = if ri < 5 then i + 5 + ri else i + 14 - ri in
		in_row j (ri + 1)

(* Return the cell up and to the right, or no_cell. *)
let ur i =
	check_cell i;
	let ri = row i in
	if ri = 10 then no_cell
	else
		let j = if ri < 5 then i + 6 + ri else i + 15 - ri in
		in_row j (ri + 1)

(* Return the cell down and to the left, or no_cell. *)
let dl i =
	check_cell i;
	let ri = row i in
	if ri = 0 then no_cell
	else
		let j = if ri <= 5 then i - 5 - ri else i - 16 + ri in
		in_row j (ri - 1)

(* Return the cell down and to the right, or no_cell. *)
let dr i =
	check_cell i;
	let ri = row i in
	if ri = 0 then no_cell
	else
		let j = if ri <= 5 then i - 4 - ri else i - 15 + ri in
		in_row j (ri - 1)

(* Return the cell immediately to the left, or no_cell. *)
let l i =
	check_cell i;
	if i > 0 && row (i - 1) = row i then i - 1
	else no_cell

(* Return the cell immediately to the right, or no_cell. *)
let r i =
	check_cell i;
	if i < cell_count - 1 && row (i + 1) = row i then i + 1
	else no_cell

