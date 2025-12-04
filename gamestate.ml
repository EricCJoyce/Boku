type color = Purple | Blue

type piece =
  | Empty
  | Stone of color

type phase =
  | Place
  | Capture

type state =
  {
    side_to_move : color;
    board        : piece array;
    curr_phase   : phase;
    prohibited   : int;
  }

type move =
  {
    move_type : phase;
    target    : int;
  }
