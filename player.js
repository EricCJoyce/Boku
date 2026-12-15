const STATUS_UNSEARCHED = 0;                                        //  Branch object has not been examined at all.
const STATUS_BOOK_LOOKUP = 1;                                       //  Call to back-end book-lookup is currently out.
const STATUS_SEARCHING = 2;                                         //  This branch has been pushed/initialized as root, and negamax is in some state.
const STATUS_DONE_SEARCH = 3;                                       //  No Negamax search is active for this branch; 'depth' is the last completed depth.
const STATUS_FAILED_SEARCH = 4;                                     //  Do not retry a failed search on this branch; retain the last completed result.
const STATUS_NO_MOVE = 5;                                           //  No verified legal move is available (e.g. a terminal position).

const NEGAMAX_STATUS_IDLE           = 0x00;                         //  (See C++ code) No search running. Awaiting instructions.
const NEGAMAX_STATUS_RUNNING        = 0x01;                         //  (See C++ code) Search running.
const NEGAMAX_STATUS_DONE           = 0x02;                         //  (See C++ code) Search complete.
const NEGAMAX_STATUS_STOP_REQUESTED = 0x03;                         //  (See C++ code) Will halt the present search at the next safe point.
const NEGAMAX_STATUS_STOP_TIME      = 0x04;                         //  (See C++ code) Will halt the present search at the next safe point, owing to time constraints.
const NEGAMAX_STATUS_ABORTED        = 0x05;                         //  (See C++ code) Search was hard-killed: be wary of partial results.
const NEGAMAX_STATUS_ERROR          = 0xFF;                         //  (See C++ code) An error has occurred.

const NEGAMAX_CTRL_STOP_REQUESTED   = 0x01;                         //  (See C++ code) Set this byte in commandFlags to request that the present search stop.
const NEGAMAX_CTRL_HARD_ABORT       = 0x02;                         //  (See C++ code) Set this byte in commandFlags to request that the present search abort.
const NEGAMAX_CTRL_STOP_TIME        = 0x04;                         //  (See C++ code) Request that the present search stop because its time budget has expired.

                                                                    //  Per-frame search limits. One pulse preserves the original scheduling behavior.
const _NEGAMAX_HEARTBEAT_BUDGET_MS = 0.5;                           //  Soft time allowance for additional search pulses (milliseconds).
const _NEGAMAX_HEARTBEAT_MAX_PULSES = 4;                            //  Up to four pulses per frame; set to 1 to disable batching.

/* A.I. Player class for BOKU. */
class Player
  {
    /**********************************************************************************************
     Constructor                                                                                  */

    constructor()
      {
        this.team = 'Blue';                                         //  In {'Purple', 'Blue'}. Default to Blue.
        this.currentPly = 1;                                        //  Target depth of the current iterative-deepening round.
        this.maxPly = 1;                                            //  Maximum depth to which this A.I. should search.

        this.searchId = 0;                                          //  Monotonic persistent branch/search identifier.
        this.nodeCtr = 0;                                           //  Reset after every turn.

        this.branches = [];                                         //  Array of Objects, each {ByteArray(GameState), uchar(depth), ByteArray(Move)}.
        this.branchIterator = 0;                                    //                          The state in which    Depth to      The agent's reply.
                                                                    //                          the agent may act.    which agent   (Having searched.)
                                                                    //                                                has searched.
        //////////////////////////////////////////////////////////////  The evaluation engine.
        this.planningEngine = null;                                 //  Boku instance with an independent game state.
        this.evaluationEngine = null;                               //  WebAssembly Module containing evaluation functions.

        this.evalInputBuffer = null;                                //  Float32Array: Buffer for network input.

        this.evalWeightsBuffer = null;                              //  ByteArray: Buffer for network weights.



        //////////////////////////////////////////////////////////////  The negamax engine.
        this.negamaxEngine = null;                                  //  WebAssembly Module containing the negamax search engine.

        this.negamaxInputOffset = null;                             //  (Offset into Module memory.)
        this.negamaxInputBuffer = null;                             //  ByteArray: Input buffer for tree search. Encode a query-gamestate here.
                                                                    //             When Player asks negamax something.
        this.negamaxParamsOffset = null;                            //  (Offset into Module memory.)
        this.negamaxParamsBuffer = null;                            //  ByteArray: Input buffer for search parameters.

        this.negamaxOutputOffset = null;                            //  (Offset into Module memory.)
        this.negamaxOutputBuffer = null;                            //  ByteArray: Output buffer for tree search. Decode an answer from here.
                                                                    //             When negamax answers Player.
        this.negamaxQueryGameStateOffset = null;                    //  (Offset into Module memory.)
        this.negamaxQueryGameStateBuffer = null;                    //  ByteArray: Used by the negamax module to pass encoded game states to the evaluation module.

        this.negamaxQueryMoveOffset = null;                         //  (Offset into Module memory.)
        this.negamaxQueryMoveBuffer = null;                         //  ByteArray: Used by the negamax module to pass encoded moves to the evaluation module.

        this.negamaxAnswerGameStateOffset = null;                   //  (Offset into Module memory.)
        this.negamaxAnswerGameStateBuffer = null;                   //  ByteArray: Used by the negamax module to receive encoded game states from the evaluation module.

        this.negamaxAnswerMovesOffset = null;                       //  (Offset into Module memory.)
        this.negamaxAnswerMovesBuffer = null;                       //  ByteArray: Used by the negamax module to receive encoded moves from the evaluation module.

        this.ZobristHashOffset = null;                              //  (Offset into Module memory.)
        this.ZobristHashBuffer = null;                              //  ByteArray representation of the Zobrist hasher.

        this.TranspositionTableOffset = null;                       //  (Offset into Module memory.)
        this.TranspositionTableBuffer = null;                       //  ByteArray representation of the transposition table.

        this.negamaxSearchOffset = null;                            //  (Offset into Module memory.)
        this.negamaxSearchBuffer = null;                            //  ByteArray: Working node buffer for tree-search.

        this.negamaxMovesOffset = null;                             //  (Offset into Module memory.)
        this.negamaxMovesBuffer = null;                             //  ByteArray: Working move buffer for tree-search.

        this.negamaxKillerMovesOffset = null;                       //  (Offset into Module memory.)
        this.negamaxKillerMovesBuffer = null;                       //  ByteArray representation of the killer-moves table.

        this.negamaxHistoryHeuristicOffset = null;                  //  (Offset into Module memory.)
        this.negamaxHistoryHeuristicBuffer = null;                  //  ByteArray representation of the history-heuristic table.

        this.negamaxStatisticsOffset = null;                        //  (Offset into Module memory.)
        this.negamaxStatisticsBuffer = null;                        //  ByteArray representation of statistics collected during search.

        //////////////////////////////////////////////////////////////  Fetch, instantiate, and connect the Evaluation Module.
        fetch('obj/wasm/eval.wasm', {headers: {'Content-Type': 'application/wasm'} })
        .then(response => response.arrayBuffer())
        .then(bytes =>
          {
            WebAssembly.instantiate(bytes,
              {
                env: {
                       memoryBase: 0,
                       tableBase: 0,
                                                                    //  Compiled with -s INITIAL_HEAP=1048576 = 16 pages.
                       memory: new WebAssembly.Memory({initial: 16, maximum: 16}),
                       table: new WebAssembly.Table({initial: 0, element: 'anyfunc'})
                     }
              })
            .then(async instance =>
              {
                this.evaluationEngine = instance;
                                                                    //  Float32 array for network input.
                this.evalInputBuffer = new Float32Array(this.evaluationEngine.instance.exports.memory.buffer, this.evaluationEngine.instance.exports.getInputBuffer(), 880);
                                                                    //  Byte array for network weights.
                this.evalWeightsBuffer = new Uint8Array(this.evaluationEngine.instance.exports.memory.buffer, this.evaluationEngine.instance.exports.getWeightsBuffer(), this.evaluationEngine.instance.exports.weightsBufferSize());



                elementsLoaded++;                                   //  Check evaluationEngine off our list.

                console.log('Evaluation WASM memory: ', (this.evaluationEngine.instance.exports.memory.buffer.byteLength / (1024 * 1024)).toFixed(2), 'MiB');

                                                                    //  Load Lunch Meat's trained network weights.
                const response = await fetch('obj/wasm/lunch-meat-weights.bin');

                if(!response.ok)
                  throw new Error('Lunch Meat: unable to retrieve weights.');

                const weights = await response.arrayBuffer();

                if(weights.byteLength !== this.evalWeightsBuffer.byteLength)
                  throw new Error('Lunch Meat: incorrect weights-file size.');

                this.evalWeightsBuffer.set(new Uint8Array(weights));

                elementsLoaded++;                                   //  Check evaluationEngine off our list.
                console.log('Lunch Meat: loaded ' + weights.byteLength + ' weight bytes.');

                                                                    //  Load the tree-search module AFTER the evaluation module is complete.
                                                                    //  Fetch, instantiate, and connect the Negamax Module.
                fetch('obj/wasm/negamax.wasm', {headers: {'Content-Type': 'application/wasm'} })
                .then(response => response.arrayBuffer())
                .then(bytes =>
                  {
                    WebAssembly.instantiate(bytes,
                      {
                        env: {
                               memoryBase: 0,
                               tableBase: 0,
                                                                    //  Compiled with -s INITIAL_MEMORY=19005440 = 290 pages.
                               memory: new WebAssembly.Memory({initial: 290}),
                               table: new WebAssembly.Table({initial: 1, element: 'anyfunc'}),
                               _copyQuery2EvalGSInput: function()
                                 {
                                                                    //  Copy negamaxEngine's query buffer contents
                                                                    //  to planningEngine's internal game state.
                                   const encoded = String.fromCharCode(...this.negamaxQueryGameStateBuffer);
                                   this.planningEngine.load_state(encoded);

                                   return;
                                 }.bind(this),
                               _copyQuery2EvalMoveInput: function()
                                 {
                                                                    //  DELIBERATELY MADE A NO-OP:
                                                                    //  _makeMove applies both bytes directly from negamaxQueryMoveBuffer.
                                   return;
                                 }.bind(this),
                               _copyEvalOutput2AnswerGSBuffer: function()
                                 {
                                   const state = this.planningEngine.get_state();
                                   if(typeof state != 'string' || state.length != _GAMESTATE_BYTE_SIZE)
                                     throw new Error('Lunch Meat: invalid planning game-state size.');
                                   var i;                           //  Copy planningEngine's output state
                                                                    //  to negamaxEngine's answer-gamestate buffer.
                                   for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
                                     {
                                       const byte = state.charCodeAt(i);
                                       if(byte > 255)
                                         throw new Error('Lunch Meat: invalid planning game-state byte.');
                                       this.negamaxAnswerGameStateBuffer[i] = byte;
                                     }
                                   return;
                                 }.bind(this),
                               _copyEvalOutput2AnswerMovesBuffer: function(len)
                                 {
                                   var i, j;

                                   if(!Number.isInteger(len) || len < 0 || len > _MAX_MOVES)
                                     throw new Error('Lunch Meat: invalid move count.');
                                   const view = new DataView(this.negamaxAnswerMovesBuffer.buffer,
                                                             this.negamaxAnswerMovesBuffer.byteOffset,
                                                             this.negamaxAnswerMovesBuffer.byteLength);

                                   const size = _MOVE_BYTE_SIZE + 5;//  Copy planningEngine's output
                                   for(i = 0; i < len; i++)         //  to negamaxEngine's answer-moves buffer.
                                     {
                                       const placement = this.planningEngine.move_placement_client(i);
                                       const capture = this.planningEngine.move_capture_client(i);
                                       const score = this.planningEngine.move_score_client(i);
                                       const quiet = this.planningEngine.move_quiet_client(i);

                                       if(!this.validMoveEncoding(placement, capture) || !Number.isInteger(score) ||
                                          score < -2147483648 || score > 2147483647)
                                         throw new Error('Lunch Meat: invalid scored move from the planning module.');
                                       j = i * size;

                                       this.negamaxAnswerMovesBuffer[j] = placement;
                                       this.negamaxAnswerMovesBuffer[j + 1] = capture;
                                       view.setInt32(j + 2, score, true);
                                       this.negamaxAnswerMovesBuffer[j + 6] = quiet ? 0 : 1;
                                     }
                                   return;
                                 }.bind(this),
                               _isTerminal: function()              //  Returns bool.
                                 {
                                   return this.planningEngine.is_terminal_client();
                                 }.bind(this),
                               _isSideToMoveInCheck: function()
                                 {
                                   return this.planningEngine.is_side_to_move_in_check_client();
                                 }.bind(this),
                               _makeMove: function()
                                 {
                                   this.planningEngine.make_move_client(this.negamaxQueryMoveBuffer[0], this.negamaxQueryMoveBuffer[1]);
                                   return;
                                 }.bind(this),
                               _evaluate: function()                //  Returns float.
                                 {
                                   const friendly = this.planningEngine.side_to_move_client();
                                   const result = this.planningEngine.is_win_client();
                                   if(result === GAME_OVER_DRAW)
                                     return 0.0;
                                   if(result !== GAME_ONGOING)
                                     return result === friendly ? 1.0 : -1.0;
                                                                    //  Interpret the game state.
                                   const features = this.planningEngine.get_features_client(friendly);
                                                                    //  Copy the interpretation into the forward-pass module.
                                   this.evalInputBuffer.set(features);
                                                                    //  Run the forward pass and return the evaluation to negamax.
                                   const score = this.evaluationEngine.instance.exports.evaluate_eval();
                                   if(!Number.isFinite(score))
                                     return NaN;                    //  Let Negamax reject a nonfinite neural evaluation.
                                   return Math.max(-0.999999, Math.min(0.999999, score));
                                 }.bind(this),
                               _getMoves: function()                //  Returns unsigned int.
                                 {
                                   return this.planningEngine.get_moves_client();
                                 }.bind(this)
                             }
                      })
                    .then(instance =>
                      {
                        var i;

                        this.negamaxEngine = instance;
                                                                    //  Assign offset to input buffer. This receives a game state as a byte array.
                        this.negamaxInputOffset = this.negamaxEngine.instance.exports.getInputBuffer();
                        this.negamaxInputBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxInputOffset, _GAMESTATE_BYTE_SIZE);
                                                                    //  Assign offset to parameters buffer.
                        this.negamaxParamsOffset = this.negamaxEngine.instance.exports.getParametersBuffer();
                        this.negamaxParamsBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxParamsOffset, _PARAMETER_ARRAY_SIZE);
                                                                    //  Assign offset to output buffer.
                                                                    //  This receives a game state, a 1-byte uchar (depth achieved), a move, a 4-byte float (score).
                        this.negamaxOutputOffset = this.negamaxEngine.instance.exports.getOutputBuffer();
                        this.negamaxOutputBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxOutputOffset, _GAMESTATE_BYTE_SIZE + 1 + _MOVE_BYTE_SIZE + 4);
                                                                    //  Assign offset to input buffer. This receives a game state as a byte array.
                        this.negamaxQueryGameStateOffset = this.negamaxEngine.instance.exports.getQueryGameStateBuffer();
                        this.negamaxQueryGameStateBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxQueryGameStateOffset, _GAMESTATE_BYTE_SIZE);
                                                                    //  Assign offset to input buffer. This receives a game state as a byte array.
                        this.negamaxQueryMoveOffset = this.negamaxEngine.instance.exports.getQueryMoveBuffer();
                        this.negamaxQueryMoveBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxQueryMoveOffset, _MOVE_BYTE_SIZE);
                                                                    //  Assign offset to auxiliary buffer.
                                                                    //  This is a receiving buffer, temporarily holding output from the evaluation module before converting these data to negamax nodes.
                        this.negamaxAnswerGameStateOffset = this.negamaxEngine.instance.exports.getAnswerGameStateBuffer();
                        this.negamaxAnswerGameStateBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxAnswerGameStateOffset, _GAMESTATE_BYTE_SIZE);
                                                                    //  Assign offset to auxiliary buffer.
                                                                    //  This is a receiving buffer, temporarily holding output from the evaluation module before converting these data to negamax nodes.
                        this.negamaxAnswerMovesOffset = this.negamaxEngine.instance.exports.getAnswerMovesBuffer();
                        this.negamaxAnswerMovesBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxAnswerMovesOffset, _MAX_MOVES * (_MOVE_BYTE_SIZE + 5));
                                                                    //  Assign offset to Zobrist hash buffer.
                                                                    //  This receives 8 * _ZHASH_TABLE_SIZE bytes. Sections of 8 bytes treated as unsigned long longs.
                        this.ZobristHashOffset = this.negamaxEngine.instance.exports.getZobristHashBuffer();
                        this.ZobristHashBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.ZobristHashOffset, _HASH_VALUE_BYTE_SIZE * _ZHASH_TABLE_SIZE);
                                                                    //  Assign offset to Transposition Table buffer.
                        this.TranspositionTableOffset = this.negamaxEngine.instance.exports.getTranspositionTableBuffer();
                        this.TranspositionTableBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.TranspositionTableOffset, 1 + _TRANSPO_TABLE_SIZE * _TRANSPO_RECORD_BYTE_SIZE);
                                                                    //  Assign offset to tree-search buffer.
                                                                    //  This is a working buffer that receives bytes from the evaluation engine.
                        this.negamaxSearchOffset = this.negamaxEngine.instance.exports.getNegamaxSearchBuffer();
                        this.negamaxSearchBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxSearchOffset, 4 + _NEGAMAX_NODE_STACK_CAPACITY * _NEGAMAX_NODE_BYTE_SIZE);
                                                                    //  Assign offset to tree-search buffer.
                                                                    //  This is a working buffer that receives bytes from the evaluation engine.
                        this.negamaxMovesOffset = this.negamaxEngine.instance.exports.getNegamaxMovesBuffer();
                        this.negamaxMovesBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxMovesOffset, 4 + _NEGAMAX_MOVE_ARENA_CAPACITY * _NEGAMAX_MOVE_BYTE_SIZE);
                                                                    //  Assign offset to auxiliary buffer.
                                                                    //  This is a working buffer that holds the killer-moves table.
                        this.negamaxKillerMovesOffset = this.negamaxEngine.instance.exports.getKillerMovesBuffer();
                        this.negamaxKillerMovesBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxKillerMovesOffset, _KILLER_MOVE_PER_PLY * _KILLER_MOVE_MAX_DEPTH);
                                                                    //  Assign offset to auxiliary buffer.
                                                                    //  This is a working buffer that holds the history-heuristic table.
                        this.negamaxHistoryHeuristicOffset = this.negamaxEngine.instance.exports.getHistoryTableBuffer();
                        this.negamaxHistoryHeuristicBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxHistoryHeuristicOffset, 2 * _NOTHING);
                                                                    //  Assign offset to auxiliary buffer.
                                                                    //  This is a working buffer that holds negamax statistics.
                        this.negamaxStatisticsOffset = this.negamaxEngine.instance.exports.getStatisticsBuffer();
                        this.negamaxStatisticsBuffer = new Uint8Array(this.negamaxEngine.instance.exports.memory.buffer, this.negamaxStatisticsOffset, _STATS_BUFFER_SIZE);
                        this.TranspositionTableBuffer[0] = 1;       //  Set "generation byte" to 1.

                        elementsLoaded++;                           //  Check negaMaxEngine off our list.

                        console.log('Negamax WASM memory: ', (this.negamaxEngine.instance.exports.memory.buffer.byteLength / (1024 * 1024)).toFixed(2), 'MiB');

                                                                    //  Load a Zobrist Hasher.
                        var ReqXML = new XMLHttpRequest();          //  IE 7+, Firefox, Chrome, Opera, Safari.
                        var params = 'sendRequest=eggsnhash';
                        ReqXML.parent = this;                       //  Add a reference to the Player object inside this callback function.

                        ReqXML.open("POST", 'obj/sess/reqzhash.php', true);
                        ReqXML.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
                        ReqXML.onreadystatechange = function()
                          {
                            if(ReqXML.readyState == 4 && ReqXML.status == 200)
                              {
                                if(ReqXML.responseText == "")       //  Null return: unknown error.
                                  {
                                    switch(currentLang)
                                      {
                                        case "Spanish": alert(alertStringScrub("Error"));  break;
                                        case "German": alert(alertStringScrub("Fehler"));  break;
                                        case "Polish": alert(alertStringScrub("B&#322;&#261;d na stronie"));  break;
                                        default: alert(alertStringScrub("Error"));
                                      }
                                  }
                                else
                                  {
                                    var parse = ReqXML.responseText.split('|');
                                    var i;
                                    if(parse[0] == 'boku' && parse[1] == 'ok')
                                      {
                                        parse = parse[2].split(',');//  Repurpose "parse".
                                        const keyCount = parseInt(parse[0], 10);
                                        console.log(keyCount + ' Zobrist keys.');
                                        if(keyCount != _ZHASH_TABLE_SIZE || parse.length != 1 + _HASH_VALUE_BYTE_SIZE * keyCount)
                                          {
                                            console.error('Lunch Meat: malformed Zobrist hasher.');
                                            return;
                                          }
                                                                    //  Load into Zobrist-hasher's buffer.
                                        for(i = 1; i < parse.length; i++)
                                          this.parent.ZobristHashBuffer[i - 1] = parseInt(parse[i], 10)

                                        elementsLoaded++;           //  Check Zobrist hasher off our list.
                                        loadTotalReached();         //  Check the total.
                                      }
                                    else                            //  Error-label or garbage.
                                      {
                                        switch(currentLang)
                                          {
                                            case "Spanish": alert(alertStringScrub("Error"));  break;
                                            case "German": alert(alertStringScrub("Fehler"));  break;
                                            case "Polish": alert(alertStringScrub("B&#322;&#261;d na stronie"));  break;
                                            default: alert(alertStringScrub("Error"));
                                          }
                                      }
                                  }
                              }
                          };
                        ReqXML.send(params);
                      });
                  });
              });
          });
      }

    /**********************************************************************************************
     Step orchestration                                                                           */

    /* Called on every frame, except while animating, as long as the game is not over. */
    step()
      {
        if(this.planningEngine == null || this.evaluationEngine == null || this.negamaxEngine == null)
          return;

        if(CurrentTurn == this.team)
          this.stepMyTurn();
        else
          this.stepPondering();

        return;
      }

    /* Advance Lunch Meat while it is Lunch Meat's turn. */
    stepMyTurn()
      {
        var branch;
                                                                    //  Pondering branches describe possible positions after the opponent moves.
                                                                    //  As soon as the opponent has actually moved, retain only the branch matching
                                                                    //  the real position.
                                                                    //  Any active search belongs to the old pondering schedule and is stopped first.
        if(!this.hasSingleCurrentBranch())
          this.adoptCurrentPosition();

        if(this.branches.length != 1)
          return;

        this.branchIterator = 0;
        branch = this.branches[0];

        switch(branch.status)
          {
            case STATUS_UNSEARCHED:
              this.lookup(0);
              break;

            case STATUS_BOOK_LOOKUP:
              break;

            case STATUS_SEARCHING:
              this.pulseSearch(0);
                                                                    //  On interruption or failure, use the last COMPLETED iteration,
                                                                    //  or a legal fallback if no iteration has been completed.
              if(branch.status == STATUS_FAILED_SEARCH)
                this.playBestMove(branch);
              break;

            case STATUS_DONE_SEARCH:
              if(branch.bookHit || branch.depth >= this.maxPly)
                this.playBestMove(branch);
              else
                {
                  this.currentPly = Math.min(this.maxPly, Math.max(1, branch.depth + 1));
                  this.initializeSearch(0, this.currentPly);
                }
              break;

            case STATUS_FAILED_SEARCH:
              this.playBestMove(branch);
              break;

            case STATUS_NO_MOVE:
              break;                                                //  No legal action. Leave adjudication to the game logic.

            default:
              console.error('Lunch Meat: unknown branch status on AI turn: ' + branch.status);
              break;
          }

        return;
      }

    /* Advance Lunch Meat while the opponent is thinking. */
    stepPondering()
      {
        var branch;

        if(this.branches.length == 0)
          {
            this.branch();
            return;
          }
                                                                    //  Once every non-book branch has reached maxPly, pondering is complete.
                                                                    //  There is no reason to initialize a dummy Negamax search while we wait for the opponent.
        if(this.ponderingComplete())
          return;

        if(this.branchIterator >= this.branches.length)
          this.branchIterator = 0;

        branch = this.branches[this.branchIterator];

        switch(branch.status)
          {
            case STATUS_UNSEARCHED:
              this.lookup(this.branchIterator);
              break;

            case STATUS_BOOK_LOOKUP:
              break;

            case STATUS_SEARCHING:
              this.pulseSearch(this.branchIterator);
              break;

            case STATUS_DONE_SEARCH:
                                                                    //  A branch may lag behind the current iterative-deepening round
                                                                    //  (for example, because its book lookup returned late).
                                                                    //  Catch it up one depth at a time.
              if(!branch.bookHit && branch.depth < this.currentPly)
                this.initializeSearch(this.branchIterator, branch.depth + 1);
              else
                this.advancePonderingBranch();
              break;

            case STATUS_FAILED_SEARCH:
            case STATUS_NO_MOVE:
              this.advancePonderingBranch();                        //  No further search on this branch.
              break;

            default:
              console.error('Lunch Meat: unknown branch status while pondering: ' + branch.status);
              this.advancePonderingBranch();
              break;
          }

        return;
      }

    /* True IFF the sole retained branch is the position currently displayed by the game. */
    hasSingleCurrentBranch()
      {
        return (this.branches.length == 1 && this.byteArrCmp(gameStateBuffer, this.branches[0].gamestate));
      }

    /* Stop any obsolete search, then retain/create exactly one branch for the position that actually resulted from the opponent's move. */
    adoptCurrentPosition()
      {
        var index;
        var branch;

        this.stopObsoleteSearch();

        index = this.findBranchByGameState(gameStateBuffer);
        if(index >= 0)
          branch = this.branches[index];
        else
          branch = this.makeBranch(gameStateBuffer);
                                                                    //  If this branch happened to be the one whose deeper iteration was interrupted,
                                                                    //  its durable result is still whatever is recorded in branch.depth/bestMove.
        if(branch.status == STATUS_SEARCHING)
          branch.status = STATUS_DONE_SEARCH;

        this.branches = [branch];
        this.branchIterator = 0;
        this.currentPly = Math.min(this.maxPly, Math.max(1, branch.depth + 1));

        return;
      }

    /* Stop a search that belonged to the old pondering schedule.
       Completed work is harvested; incomplete work is discarded from the DFS stack but its TT entries remain available. */
    stopObsoleteSearch()
      {
        var status;
        var activeIndex;

        status = this.negamaxEngine.instance.exports.getStatus();
        activeIndex = this.findActiveBranchIndex();

        if(status == NEGAMAX_STATUS_RUNNING)
          {
            try
              {
                this.negamaxEngine.instance.exports.setControlFlag(NEGAMAX_CTRL_STOP_REQUESTED);
                this.negamaxEngine.instance.exports.negamax();
                status = this.negamaxEngine.instance.exports.getStatus();
              }
            catch(error)
              {
                console.error('Lunch Meat: error while stopping obsolete search.', error);
                status = NEGAMAX_STATUS_ERROR;
              }
          }

        if(status == NEGAMAX_STATUS_DONE && activeIndex >= 0 &&
           this.branches[activeIndex].status == STATUS_SEARCHING)
          this.harvestCompletedSearch(activeIndex);                 //  Harvest only ONCE, if not already harvested.
        else
          {
            this.collectNodes(activeIndex);
            if(activeIndex >= 0 && this.branches[activeIndex].status == STATUS_SEARCHING)
              {                                                     //  An intentional stop during pondering is not a failed search.
                if(status == NEGAMAX_STATUS_STOP_REQUESTED)
                  this.branches[activeIndex].status = STATUS_DONE_SEARCH;
                else
                  this.branches[activeIndex].status = STATUS_FAILED_SEARCH;
              }
          }

        return;
      }

    /* Advance one active Negamax search, within the per-frame pulse and time limits.
       Terminal statuses are never pulsed again.
       Reaching a frame limit merely yields to the renderer; it does NOT stop the search or discard its DFS stack. */
    pulseSearch(branchIndex)
      {
        var status;
        var branch;
        var pulses, deadline;

        branch = this.branches[branchIndex];
        if(this.findActiveBranchIndex() != branchIndex)
          {
            console.error('Lunch Meat: active Negamax search ID does not match its branch.');
            this.stopObsoleteSearch();
            branch.status = STATUS_FAILED_SEARCH;
            return NEGAMAX_STATUS_ERROR;
          }

        status = this.negamaxEngine.instance.exports.getStatus();

        if(status == NEGAMAX_STATUS_RUNNING)
          {
            try
              {
                pulses = 0;
                                                                    //  With a single-pulse limit, do not even query the clock.
                deadline = (_NEGAMAX_HEARTBEAT_MAX_PULSES > 1) ? performance.now() + _NEGAMAX_HEARTBEAT_BUDGET_MS : 0;
                do
                  {
                    this.negamaxEngine.instance.exports.negamax();
                    status = this.negamaxEngine.instance.exports.getStatus();
                    pulses++;
                  }
                                                                    //  Check time BETWEEN pulses; an individual pulse cannot be interrupted.
                while(status == NEGAMAX_STATUS_RUNNING && pulses < _NEGAMAX_HEARTBEAT_MAX_PULSES && performance.now() < deadline);
              }
            catch(error)
              {
                console.error('Lunch Meat: Negamax pulse failed.', error);
                status = NEGAMAX_STATUS_ERROR;
              }
          }

        switch(status)
          {
            case NEGAMAX_STATUS_RUNNING:
              break;

            case NEGAMAX_STATUS_DONE:
              this.harvestCompletedSearch(branchIndex);
              break;

            case NEGAMAX_STATUS_STOP_REQUESTED:
            case NEGAMAX_STATUS_STOP_TIME:
            case NEGAMAX_STATUS_ABORTED:
            case NEGAMAX_STATUS_ERROR:
              if(status == NEGAMAX_STATUS_ERROR)
                console.error('Lunch Meat: Negamax reported a search error.');
              this.collectNodes(branchIndex);
              branch.status = STATUS_FAILED_SEARCH;
              break;

            default:
              console.error('Lunch Meat: unexpected Negamax status during search: ' + status);
              this.collectNodes(branchIndex);
              branch.status = STATUS_FAILED_SEARCH;
              break;
          }

        return status;
      }

    /* Harvest a COMPLETED search only after checking both identifiers available to us:
       the Negamax search ID and the root game-state bytes copied into its output buffer. */
    harvestCompletedSearch(branchIndex)
      {
        var branch;
        var depthAchieved;
        var targetDepth;
        var score;
        var move, capture;
        var i;

        if(branchIndex < 0 || branchIndex >= this.branches.length)
          return false;

        branch = this.branches[branchIndex];
        if(branch.status != STATUS_SEARCHING || this.negamaxEngine.instance.exports.getStatus() != NEGAMAX_STATUS_DONE)
          return false;

        if(this.negamaxEngine.instance.exports.getSearchId() != branch.id)
          {
            console.error('Lunch Meat: refusing stale Negamax result (search ID mismatch).');
            this.collectNodes(-1);
            branch.status = STATUS_FAILED_SEARCH;
            return false;
          }

        for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
          if(this.negamaxOutputBuffer[i] != branch.gamestate[i])
            {
              console.error('Lunch Meat: refusing stale Negamax result (root game-state mismatch).');
              this.collectNodes(branchIndex);
              branch.status = STATUS_FAILED_SEARCH;
              return false;
            }

        depthAchieved = this.negamaxEngine.instance.exports.finalDepthAchieved();
        targetDepth = this.negamaxEngine.instance.exports.getTargetDepth();
        score = this.negamaxEngine.instance.exports.finalScore();
        move = this.negamaxOutputBuffer[_GAMESTATE_BYTE_SIZE + 1];  //  Boku encodes placement and capture separately.
        capture = this.negamaxOutputBuffer[_GAMESTATE_BYTE_SIZE + 2];

        this.collectNodes(branchIndex);

        if(depthAchieved < 1 || depthAchieved != targetDepth || targetDepth != branch.targetDepth || depthAchieved < branch.depth)
          {
            console.error('Lunch Meat: unexpected completed search depth: ' + depthAchieved + ' (expected ' + branch.targetDepth + ').');
            branch.status = STATUS_FAILED_SEARCH;
            return false;
          }

        if(!Number.isFinite(score) || !this.isLegalMove(branch, move, capture))
          {
            console.error('Lunch Meat: refusing Negamax result with invalid score or illegal move.');
            branch.status = STATUS_FAILED_SEARCH;
            return false;
          }

        this.printTTStats(depthAchieved);
                                                                    //  Only NOW commit the complete result. Never pair an older depth
                                                                    //  with a newer move or score from a rejected iteration.
        branch.bestMove[0] = move;
        branch.bestMove[1] = capture;
        branch.depth = depthAchieved;
        branch.score = score;
        branch.status = STATUS_DONE_SEARCH;

        return true;
      }

    printTTStats(depthAchieved)
      {
        const probes = this.negamaxEngine.instance.exports.getTTProbes();
        const hits = this.negamaxEngine.instance.exports.getTTHits();
        const qualified = this.negamaxEngine.instance.exports.getTTDepthQualified();
        const cutoffs = this.negamaxEngine.instance.exports.getTTCutoffs();
        const hitPct = probes > 0 ? (100.0 * hits / probes).toFixed(2) : '0.00';
        const qualifiedPct = probes > 0 ? (100.0 * qualified / probes).toFixed(2) : '0.00';
        const cutoffPct = probes > 0 ? (100.0 * cutoffs / probes).toFixed(2) : '0.00';

        console.log('  TT depth ' + depthAchieved + ': ');
        console.log('    probes=' + probes);
        console.log('    hits=' + hits + ' (' + hitPct + '%)');
        console.log('    depth-qualified=' + qualified + ' (' + qualifiedPct + '%)');
        console.log('    cutoffs=' + cutoffs + ' (' + cutoffPct + '%)');
      }

    /* Account for work performed by the current Negamax run and reset its per-run counter. */
    collectNodes(branchIndex)
      {
        var nodesSearched;

        nodesSearched = this.negamaxEngine.instance.exports.getNodesSearched();
        if(nodesSearched > 0)
          {
            this.nodeCtr += nodesSearched;
            updateNodeCounter(this.nodeCtr);

            if(branchIndex >= 0 && branchIndex < this.branches.length)
              this.branches[branchIndex].nodeCtr += nodesSearched;
          }

        this.negamaxEngine.instance.exports.resetNodesSearched();
        return nodesSearched;
      }

    /* Advance to the next ponder branch.
       When a complete pass ends, raise the iterative-deepening round by one ply, up to maxPly. */
    advancePonderingBranch()
      {
        this.branchIterator++;

        if(this.branchIterator >= this.branches.length)
          {
            this.branchIterator = 0;
            if(this.currentPly < this.maxPly)
              this.currentPly++;
          }

        return;
      }

    ponderingComplete()
      {
        var i;

        for(i = 0; i < this.branches.length; i++)
          if(!this.branches[i].bookHit && this.branches[i].depth < this.maxPly &&
             this.branches[i].status != STATUS_FAILED_SEARCH && this.branches[i].status != STATUS_NO_MOVE)
            return false;

        return true;
      }

    /**********************************************************************************************
     Branch construction                                                                          */

    /* Create one branch with a unique persistent ID. */
    makeBranch(gamestate)
      {
        var branch;
        var i;

        branch = {gamestate: new Uint8Array(_GAMESTATE_BYTE_SIZE),
                  id:        this.searchId++,
                  bestMove:  [_NOTHING, _NO_CELL],                  //  Last completed result (or validated book move).
                  legalMoves: null,                                 //  Lazily generated; the first legal move is our emergency fallback.
                  depth:     0,
                  targetDepth: 0,                                   //  Depth requested for this branch's active iteration.
                  status:    STATUS_UNSEARCHED,
                  nodeCtr:   0,
                  bookHit:   false,
                  score:     0.0};

        for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
          branch.gamestate[i] = gamestate[i];

        return branch;
      }

    /* Collect all moves the opponent might make and create one future branch for each result. */
    branch()
      {
        var i, j, len;
        var moves;
        var childState;
        var encoded;

        const parentState = String.fromCharCode(...gameStateBuffer);
        this.planningEngine.load_state(parentState);

        len = this.planningEngine.get_moves_client();
        moves = [];

        for(i = 0; i < len; i++)
          {
            moves.push( {move:  new Uint8Array( [this.planningEngine.move_placement_client(i), this.planningEngine.move_capture_client(i)] ),
                         score: this.planningEngine.move_score_client(i)} );
          }

        moves.sort((a, b) => b.score - a.score);
        this.branches = [];

        for(i = 0; i < moves.length; i++)
          {
            this.planningEngine.load_state(parentState);            //  Restore the parent state before exploring each hypothetical move.

            this.planningEngine.make_move_client(moves[i].move[0], moves[i].move[1]);

            encoded = this.planningEngine.get_state();
            childState = new Uint8Array(_GAMESTATE_BYTE_SIZE);

            for(j = 0; j < _GAMESTATE_BYTE_SIZE; j++)
              childState[j] = encoded.charCodeAt(j);

            this.branches.push(this.makeBranch(childState));
          }

        this.planningEngine.load_state(parentState);                //  Leave planningEngine in the original position.

        this.branchIterator = 0;
        this.currentPly = 1;
        this.nodeCtr = 0;
        updateNodeCounter(this.nodeCtr);
        this.negamaxEngine.instance.exports.resetNodesSearched();
                                                                    //  Increase transposition table generation (potentially rolling over).
        this.negamaxEngine.instance.exports.incTranspoTableGeneration();
        this.negamaxEngine.instance.exports.ageHistoryTable();      //  Discount history accrued on earlier turns.

        return;
      }

    /**********************************************************************************************
     Opening Book                                                                                 */

    /* Attempt an opening-book lookup for a particular branch.
       The callback is tied to the immutable branch ID, never to mutable branchIterator.
       A stale response is simply ignored. */
    lookup(branchIndex=this.branchIterator)
      {
        var request;
        var branchId;
        var params;
        var i;

        if(branchIndex < 0 || branchIndex >= this.branches.length)
          return;

        if(this.branches[branchIndex].status != STATUS_UNSEARCHED)
          return;

        if(this.legalMovesForBranch(this.branches[branchIndex]).length == 0)
          {
            this.branches[branchIndex].status = STATUS_NO_MOVE;
            return;
          }

        branchId = this.branches[branchIndex].id;
        params = 'sendRequest=lunchmeat';
        for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
          params += '&b' + i + '=' + this.branches[branchIndex].gamestate[i];

        this.branches[branchIndex].status = STATUS_BOOK_LOOKUP;

        request = new XMLHttpRequest();
        request.open('POST', 'obj/sess/lookup.php', true);
        request.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
        request.setRequestHeader('Cache-Control', 'no-cache');
        request.timeout = 5000;                                     //  A slow/unavailable book server must not hold up search indefinitely.

        request.onreadystatechange = () =>
          {
            var index;
            var parse;
            var move, capture;

            if(request.readyState != 4)
              return;

            index = this.findBranchById(branchId);
            if(index < 0 || this.branches[index].status != STATUS_BOOK_LOOKUP)
              return;                                               //  The branch was pruned or the lookup is no longer pending.

            this.branches[index].status = STATUS_DONE_SEARCH;       //  Any lookup failure simply means: search normally.

            if(request.status != 200 || request.responseText == '')
              return;

            parse = request.responseText.split('|');
            if(parse[0] != 'boku' || parse[1] != 'found')
              return;

            if(typeof parse[2] != 'string')
              {
                console.warn('Lunch Meat: missing opening-book move.');
                return;
              }

            parse = parse[2].split(',');
            if(parse.length < _MOVE_BYTE_SIZE)
              {
                console.warn('Lunch Meat: incomplete opening-book move.');
                return;
              }
            move = /^[0-9]+$/.test(parse[0].trim()) ? Number(parse[0]) : _NOTHING;
            capture = /^[0-9]+$/.test(parse[1].trim()) ? Number(parse[1]) : -1;
            if(!this.isLegalMove(this.branches[index], move, capture))
              {
                console.warn('Lunch Meat: malformed or illegal opening-book move.');
                return;                                             //  Treat it as a book miss.
              }

            this.branches[index].bestMove[0] = move;
            this.branches[index].bestMove[1] = capture;

            this.branches[index].bookHit = true;
            this.branches[index].status = STATUS_DONE_SEARCH;
          };

        try
          {
            request.send(params);
          }
        catch(error)
          {
            console.warn('Lunch Meat: opening-book request failed.', error);
            this.branches[branchIndex].status = STATUS_DONE_SEARCH;
          }
        return;
      }

    /**********************************************************************************************
     Negamax                                                                                      */

    /* Initialize Negamax for exactly one branch and one target depth. */
    initializeSearch(branchIndex=this.branchIterator, targetDepth=this.currentPly)
      {
        var i;
        var branch;

        if(branchIndex < 0 || branchIndex >= this.branches.length)
          return false;

        branch = this.branches[branchIndex];
        if(this.legalMovesForBranch(branch).length == 0)
          {
            branch.status = STATUS_NO_MOVE;
            return false;
          }
        targetDepth = Math.max(1, Math.min(this.maxPly, targetDepth));

        for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
          this.negamaxInputBuffer[i] = branch.gamestate[i];

        this.branchIterator = branchIndex;                          //  Do NOT change currentPly, the target of the entire pondering round.
        branch.targetDepth = targetDepth;

        try
          {
            this.negamaxEngine.instance.exports.unsetControlFlag(0xFF);
            this.negamaxEngine.instance.exports.resetNodesSearched();
            this.negamaxEngine.instance.exports.setSearchId(branch.id);
            this.negamaxEngine.instance.exports.setTargetDepth(targetDepth);
            this.negamaxEngine.instance.exports.initSearch();
          }
        catch(error)
          {
            console.error('Lunch Meat: could not initialize Negamax.', error);
            branch.status = STATUS_FAILED_SEARCH;
            return false;
          }

        branch.status = STATUS_SEARCHING;
        return true;
      }

    findActiveBranchIndex()
      {
        var id;

        if(this.negamaxEngine == null)
          return -1;

        id = this.negamaxEngine.instance.exports.getSearchId();
        return this.findBranchById(id);
      }

    findBranchById(id)
      {
        var i;

        for(i = 0; i < this.branches.length; i++)
          if(this.branches[i].id == id)
            return i;

        return -1;
      }

    findBranchByGameState(gamestate)
      {
        var i;

        for(i = 0; i < this.branches.length; i++)
          if(this.byteArrCmp(gamestate, this.branches[i].gamestate))
            return i;

        return -1;
      }

    /* Verify the encoding before writing to a byte buffer, which would truncate out-of-range integers. */
    validMoveEncoding(a, b)
      {
        return (Number.isInteger(a) && a >= 0 && a < _NOTHING &&
                Number.isInteger(b) && (b == _NO_CELL || (b >= 0 && b < _NOTHING && b != a)));
      }

    /* Cache legal placement/capture pairs for this immutable branch.
       Use the private OCaml planning instance, never the live game state. */
    legalMovesForBranch(branch)
      {
        var len, i, a, b;
        var moves = [];

        if(branch.legalMoves != null)
          return branch.legalMoves;

        try
          {
            this.planningEngine.load_state(String.fromCharCode(...branch.gamestate));
            if(!this.planningEngine.is_terminal_client())
              {
                len = this.planningEngine.get_moves_client();
                if(!Number.isInteger(len) || len < 1 || len > _MAX_MOVES)
                  throw new Error('Invalid legal-move count: ' + len);

                for(i = 0; i < len; i++)
                  {
                    a = this.planningEngine.move_placement_client(i);
                    b = this.planningEngine.move_capture_client(i);
                    if(!this.validMoveEncoding(a, b))
                      throw new Error('Invalid move from generator: ' + a + ', ' + b);
                    moves.push([a, b]);
                  }
              }
          }
        catch(error)
          {
            console.error('Lunch Meat: could not obtain legal moves.', error);
            moves = [];                                             //  Never trust a partial list.
          }

        branch.legalMoves = moves;
        return moves;
      }

    isLegalMove(branch, a, b)
      {
        return (branch != null && this.validMoveEncoding(a, b) && this.legalMovesForBranch(branch).some(move => move[0] == a && move[1] == b));
      }

    hasUsableMove(branch)
      {
        return (branch != null && this.isLegalMove(branch, branch.bestMove[0], branch.bestMove[1]));
      }

    /* Compare two encoded game states byte-for-byte. */
    byteArrCmp(a, b)
      {
        var i;

        if(a == null || b == null || a.length < _GAMESTATE_BYTE_SIZE || b.length < _GAMESTATE_BYTE_SIZE)
          return false;

        for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
          {
            if(a[i] != b[i])
              return false;
          }

        return true;
      }

    /**********************************************************************************************
     Taking Action                                                                                */

    playBestMove(branch)
      {
        if(branch == null || !this.byteArrCmp(gameStateBuffer, branch.gamestate))
          {
            console.error('Lunch Meat: refusing a move for an obsolete position.');
            return;
          }

        if(this.hasUsableMove(branch))
          {
            Select_A = branch.bestMove[0];
            Select_B = branch.bestMove[1];
          }
        else
          {                                                         //  Emergency fallback is independent of the completed result.
            const moves = this.legalMovesForBranch(branch);
            if(moves.length == 0)
              {
                branch.status = STATUS_NO_MOVE;
                console.warn('Lunch Meat: no verified legal move available.');
                return;
              }
            Select_A = moves[0][0];
            Select_B = moves[0][1];
            console.warn('Lunch Meat: playing legal fallback move ' + Select_A + ', ' + Select_B + '.');
          }

        if(this.team == 'Blue')
          {
            if(Select_B == _NO_CELL)
              animationInstruction = {a:Select_A, action:'place-blue'};
            else
              animationInstruction = {a:Select_A, b:Select_B, action:'place-blue-and-capture'};
          }
        else
          {
            if(Select_B == _NO_CELL)
              animationInstruction = {a:Select_A, action:'place-purple'};
            else
              animationInstruction = {a:Select_A, b:Select_B, action:'place-purple-and-capture'};
          }

        console.log('>>> DEBUG: ' + Select_A, Select_B);
        this.branches = [];
        this.branchIterator = 0;
        animate();

        return;
      }

    /**********************************************************************************************
     Observing State Updates                                                                      */

    commitRealMove(a, b)
      {
        var i;

        gameEngine.make_move_client(a, b);                          //  Commit the actual move.

        const encoded = gameEngine.get_state();

        for(i = 0; i < _GAMESTATE_BYTE_SIZE; i++)
          gameStateBuffer[i] = encoded.charCodeAt(i);

        return;
      }
  }
