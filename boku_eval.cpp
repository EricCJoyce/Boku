/* Boku evaluator WASM: rules bridge and memory ABI only.
   All Boku rules are delegated to the OCaml game-logic module via JavaScript.

sudo docker run --rm -v $(pwd):/src -u $(id -u):$(id -g) --mount type=bind,source=$(pwd),target=/home/src c-wasm em++ -std=c++17 -O2 -s STANDALONE_WASM -Wl,--no-entry -Wl,--export-memory -s EXPORTED_FUNCTIONS="['_getInputGameStateBuffer','_getInputMoveBuffer','_getOutputGameStateBuffer','_getOutputMovesBuffer','_getWeightsBuffer','_weightsBufferSize','_sideToMove_eval','_isTerminal_eval','_makeMove_eval','_makeNullMove_eval','_evaluate_eval','_getMoves_eval']" boku_eval.cpp -o eval.wasm

*/

#include <cstdint>
#include <cstddef>

namespace
  {
    constexpr unsigned int STATE_BYTES = 82;
    constexpr unsigned int MOVE_BYTES = 2;
    constexpr unsigned int MOVE_RECORD_BYTES = MOVE_BYTES + 4 + 1;
                                                                    //  At most 80 empty placements; each can propose at most 12 captured stones
                                                                    //  (two in each of the six directions). 960 records is conservative.
    constexpr unsigned int MAX_MOVES = 960;

    uint8_t inputGameStateBuffer[STATE_BYTES] = {};
    uint8_t inputMoveBuffer[MOVE_BYTES] = {};
    uint8_t outputGameStateBuffer[STATE_BYTES] = {};
    uint8_t outputMovesBuffer[MAX_MOVES * MOVE_RECORD_BYTES] = {};
  }

#if defined(__wasm__)
#define BOKU_IMPORT(name) __attribute__((import_module("env"), import_name(name)))
#else
#define BOKU_IMPORT(name)
#endif

extern "C"
  {
                                                                    //  JavaScript callbacks operate on the above buffers.
    BOKU_IMPORT("_boku_game_result") int boku_game_result();
    BOKU_IMPORT("_boku_make_move") void boku_make_move();
    BOKU_IMPORT("_boku_make_null_move") void boku_make_null_move();
    BOKU_IMPORT("_boku_get_moves") unsigned int boku_get_moves();

    uint8_t* getInputGameStateBuffer(void)
      {
        return inputGameStateBuffer;
      }

    uint8_t* getInputMoveBuffer(void)
      {
        return inputMoveBuffer;
      }

    uint8_t* getOutputGameStateBuffer(void)
      {
        return outputGameStateBuffer;
      }

    uint8_t* getOutputMovesBuffer(void)
      {
        return outputMovesBuffer;
      }
                                                                    //  Not populated until PyTorch/Eigen inference implementation.
    uintptr_t getWeightsBuffer(void) { return 0; }
    unsigned int weightsBufferSize(void) { return 0; }

    unsigned char sideToMove_eval(void)
      {
        return inputGameStateBuffer[80];
      }

    unsigned char isTerminal_eval(void)
      {
        return boku_game_result() != 0 ? 1 : 0;
      }

    void makeMove_eval(void)
      {
        boku_make_move();
      }

    void makeNullMove_eval(void)
      {
        boku_make_null_move();
      }

    float evaluate_eval(void)
      {
        const int result = boku_game_result();

        if(result == 0 || result == 3)
          return 0.0f;

        return result == inputGameStateBuffer[80] ? 1.0f : -1.0f;
      }

    unsigned int getMoves_eval(void)
      {
        return boku_get_moves();
      }
  }
