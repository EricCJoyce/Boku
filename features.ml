(* Lunch Meat input features: eight 11x10 planes, stored channel-first. *)

(* First board index in each row, from bottom (row 0) to top (row 10). *)
let row_starts = [| 0; 5; 11; 18; 26; 35; 45; 54; 62; 69; 75 |]

(* Map each of the 80 board cells to an offset in an 11x10 axial grid. *)
let locations =
	Array.init 80 (fun i ->
		let r = Gamestate.row i in
		let c = i - row_starts.(r) in
		let x = c + 5 - min r 5 in
		let y = 10 - r in
		10 * y + x)

(* The six directions and the three axes of Boku's board. *)
let directions =
	[Gamestate.l; Gamestate.r; Gamestate.ul; Gamestate.ur; Gamestate.dl; Gamestate.dr]

let axes =
	[(Gamestate.l, Gamestate.r); (Gamestate.ul, Gamestate.dr); (Gamestate.ur, Gamestate.dl)]

(* Count consecutive stones immediately beyond cell i in one direction. *)
let rec count gs stone direction i =
	let j = direction i in
	if j <> Gamestate.no_cell && Gamestate.cell j gs = stone then
		1 + count gs stone direction j
	else 0

(* Would placing stone at the empty cell i complete a line of five? *)
let winning_placement gs stone i =
	List.exists
		(fun (a, b) -> count gs stone a i + count gs stone b i >= 4)
		axes

(* Interpret a position from the specified player's perspective. *)
let interpret gs friendly =
	if friendly <> Gamestate.purple && friendly <> Gamestate.blue then
		invalid_arg "Features: invalid friendly player";

	let opponent = if friendly = Gamestate.purple then Gamestate.blue else Gamestate.purple in
	let input = Array.make 880 0.0 in
	let mark plane i = input.(110 * plane + locations.(i)) <- 1.0 in
	let prohibited = Gamestate.prohibited gs in

	(* Occupancy, prohibition, and fixed playable-board mask. *)
	for i = 0 to 79 do
		let stone = Gamestate.cell i gs in
		if stone = friendly then mark 0 i
		else if stone = opponent then mark 1 i;
		if i = prohibited then mark 2 i;
		mark 5 i
	done;

	(* Look for an empty, friendly, friendly, opponent capture pattern,
	   or the same pattern with colors reversed. Ignore turn and prohibition. *)
	let inspect_capture i direction =
		let a = direction i in
		if a <> Gamestate.no_cell then begin
			let b = direction a in
			if b <> Gamestate.no_cell then begin
				let c = direction b in
				if c <> Gamestate.no_cell then begin
					let sa = Gamestate.cell a gs in
					let sb = Gamestate.cell b gs in
					let sc = Gamestate.cell c gs in
					if sa = friendly && sb = friendly && sc = opponent then begin
						mark 3 a;
						mark 3 b
					end
					else if sa = opponent && sb = opponent && sc = friendly then begin
						mark 4 a;
						mark 4 b
					end
				end
			end
		end
	in

	(* Tactical features are defined for every empty cell, even if prohibited. *)
	for i = 0 to 79 do
		if Gamestate.is_empty i gs then begin
			List.iter (inspect_capture i) directions;
			if winning_placement gs friendly i then mark 6 i;
			if winning_placement gs opponent i then mark 7 i
		end
	done;

	input
