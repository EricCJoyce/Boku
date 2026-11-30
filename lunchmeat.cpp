/*

sudo docker run --rm -v $(pwd):/src -u $(id -u):$(id -g) --mount type=bind,source=$(pwd),target=/home/src c-wasm em++ -I ./ -O3 -msimd128 -I/usr/include/eigen3 -DEIGEN_NO_DEBUG -DEIGEN_DONT_PARALLELIZE -s STANDALONE_WASM -s EXPORTED_FUNCTIONS="['_getInputBuffer','_getWeightsBuffer','_weightsBufferSize','_evaluate_eval']" -Wl,--no-entry lunchmeat.cpp -o eval.wasm

*/

#include <Eigen/Dense>
#include <math.h>
#include <stdint.h>
#include <limits>

#define LUNCH_MEAT_INPUT_PLANES              8
#define LUNCH_MEAT_ROWS                     11
#define LUNCH_MEAT_COLUMNS                  10
#define LUNCH_MEAT_SQUARES             (LUNCH_MEAT_ROWS * LUNCH_MEAT_COLUMNS)
#define LUNCH_MEAT_INPUT_FLOATS        (LUNCH_MEAT_INPUT_PLANES * LUNCH_MEAT_SQUARES)
#define LUNCH_MEAT_CHANNELS                 32
#define LUNCH_MEAT_ACTIVATIONS         (LUNCH_MEAT_CHANNELS * LUNCH_MEAT_SQUARES)
#define LUNCH_MEAT_HIDDEN                   64
#define LUNCH_MEAT_BLOCKS                    4

#define LUNCH_MEAT_PARAMETER_FLOATS     238753
#define LUNCH_MEAT_PARAMETER_BYTES     (LUNCH_MEAT_PARAMETER_FLOATS * sizeof(float))

#define LUNCH_MEAT_STEM_WEIGHT_OFFSET        0
#define LUNCH_MEAT_STEM_BIAS_OFFSET        256
#define LUNCH_MEAT_BLOCK0_OFFSET           288
#define LUNCH_MEAT_HIDDEN_WEIGHT_OFFSET  13344
#define LUNCH_MEAT_HIDDEN_BIAS_OFFSET   238624
#define LUNCH_MEAT_VALUE_WEIGHT_OFFSET  238688
#define LUNCH_MEAT_VALUE_BIAS_OFFSET    238752

/**************************************************************************************************
 Prototypes  */

extern "C"
  {
    uintptr_t getInputBuffer(void);
    uintptr_t getWeightsBuffer(void);
    unsigned int weightsBufferSize(void);
    float evaluate_eval(void);
  }

static float lunchMeatForward(const float*);
static void lunchMeatStem(const float*, float*);
template<int KernelSize>
static void lunchMeatDepthwise(const float*, float*, const float*, const float*);
static void lunchMeatPointwise(const float*, float*, const float*, const float*);
static void lunchMeatPointwiseResidual(const float*, float*, const float*, const float*, const float*);
static void lunchMeatHiddenLayer(const float*);
static float lunchMeatValueHead(void);

/**************************************************************************************************
 Globals  */

alignas(16) static float lunchMeatWeights[LUNCH_MEAT_PARAMETER_FLOATS];
alignas(16) static float lunchMeatInput[LUNCH_MEAT_INPUT_FLOATS];

alignas(16) static float lunchMeatActivationA[LUNCH_MEAT_ACTIVATIONS];
alignas(16) static float lunchMeatActivationB[LUNCH_MEAT_ACTIVATIONS];
alignas(16) static float lunchMeatActivationC[LUNCH_MEAT_ACTIVATIONS];

alignas(16) static float lunchMeatHidden[LUNCH_MEAT_HIDDEN];

static constexpr unsigned int lunchMeatKernelSizes[LUNCH_MEAT_BLOCKS] = {3, 3, 5, 5};
static constexpr unsigned int lunchMeatBlockOffsets[LUNCH_MEAT_BLOCKS] = {288, 3040, 5792, 9568};

static constexpr unsigned int depthwiseWeightFloats(unsigned int k)
  {
    return LUNCH_MEAT_CHANNELS * k * k;
  }

static constexpr unsigned int pointwiseWeightFloats = LUNCH_MEAT_CHANNELS * LUNCH_MEAT_CHANNELS;

static constexpr unsigned int blockFloats(unsigned int k)
  {
    return 2 * (depthwiseWeightFloats(k) + pointwiseWeightFloats + 2 * LUNCH_MEAT_CHANNELS);
  }

static_assert(sizeof(float) == 4 && std::numeric_limits<float>::is_iec559, "Expected IEEE-754 FP32");
static_assert(LUNCH_MEAT_STEM_BIAS_OFFSET == LUNCH_MEAT_INPUT_PLANES * LUNCH_MEAT_CHANNELS, "Stem weights");
static_assert(LUNCH_MEAT_BLOCK0_OFFSET == LUNCH_MEAT_STEM_BIAS_OFFSET + LUNCH_MEAT_CHANNELS, "Stem bias");
static_assert(lunchMeatBlockOffsets[0] == LUNCH_MEAT_BLOCK0_OFFSET, "Block 0 offset");
static_assert(lunchMeatBlockOffsets[1] == lunchMeatBlockOffsets[0] + blockFloats(lunchMeatKernelSizes[0]), "Block 1 offset");
static_assert(lunchMeatBlockOffsets[2] == lunchMeatBlockOffsets[1] + blockFloats(lunchMeatKernelSizes[1]), "Block 2 offset");
static_assert(lunchMeatBlockOffsets[3] == lunchMeatBlockOffsets[2] + blockFloats(lunchMeatKernelSizes[2]), "Block 3 offset");
static_assert(LUNCH_MEAT_HIDDEN_WEIGHT_OFFSET == lunchMeatBlockOffsets[3] + blockFloats(lunchMeatKernelSizes[3]), "Hidden offset");
static_assert(LUNCH_MEAT_HIDDEN_BIAS_OFFSET == LUNCH_MEAT_HIDDEN_WEIGHT_OFFSET + LUNCH_MEAT_HIDDEN * LUNCH_MEAT_ACTIVATIONS, "Hidden weights");
static_assert(LUNCH_MEAT_VALUE_WEIGHT_OFFSET == LUNCH_MEAT_HIDDEN_BIAS_OFFSET + LUNCH_MEAT_HIDDEN, "Hidden bias");
static_assert(LUNCH_MEAT_VALUE_BIAS_OFFSET == LUNCH_MEAT_VALUE_WEIGHT_OFFSET + LUNCH_MEAT_HIDDEN, "Value weights");
static_assert(LUNCH_MEAT_PARAMETER_FLOATS == LUNCH_MEAT_VALUE_BIAS_OFFSET + 1, "Parameter count");

/**************************************************************************************************
 Using  */

using InputMatrix = Eigen::Matrix<float, LUNCH_MEAT_INPUT_PLANES, LUNCH_MEAT_SQUARES, Eigen::RowMajor>;
using ActivationMatrix = Eigen::Matrix<float, LUNCH_MEAT_CHANNELS, LUNCH_MEAT_SQUARES, Eigen::RowMajor>;
using StemWeightMatrix = Eigen::Matrix<float, LUNCH_MEAT_CHANNELS, LUNCH_MEAT_INPUT_PLANES, Eigen::RowMajor>;
using PointwiseWeightMatrix = Eigen::Matrix<float, LUNCH_MEAT_CHANNELS, LUNCH_MEAT_CHANNELS, Eigen::RowMajor>;
using Bias32 = Eigen::Matrix<float, LUNCH_MEAT_CHANNELS, 1>;
using HiddenWeightMatrix = Eigen::Matrix<float, LUNCH_MEAT_HIDDEN, LUNCH_MEAT_ACTIVATIONS, Eigen::RowMajor>;
using HiddenVector = Eigen::Matrix<float, LUNCH_MEAT_HIDDEN, 1>;
using FlatVector = Eigen::Matrix<float, LUNCH_MEAT_ACTIVATIONS, 1>;

/**************************************************************************************************
 Functions  */

/* Expose the 880-float input array to JavaScript. */
uintptr_t getInputBuffer(void)
  {
    return (uintptr_t)lunchMeatInput;
  }

/* Expose the packed, row-major FP32 weight array to JavaScript. */
uintptr_t getWeightsBuffer(void)
  {
    return (uintptr_t)lunchMeatWeights;
  }

unsigned int weightsBufferSize(void)
  {
    return LUNCH_MEAT_PARAMETER_BYTES;
  }

/* Return the network's value for the interpretation in the input buffer.
   The caller supplies the side-to-move interpretation and handles terminal states. */
float evaluate_eval(void)
  {
    return lunchMeatForward(lunchMeatInput);
  }

/**************************************************************************************************
 Network Forward  */

/* Fixed spatial mask, in tensor (y,x) coordinates, NOT game-state cell order.
   The first row has valid columns 0..4; the last row has valid columns 5..9.
   Never use an input feature plane as a substitute for this architectural mask. */
static constexpr bool lunchMeatValidCell(int row, int col)
  {
    return row >= 0 && row < LUNCH_MEAT_ROWS && col >= 0 && col < LUNCH_MEAT_COLUMNS && col >= row - 5 && col < row + 5;
  }

/* Zero invalid cells in a channel-first matrix. */
template<typename MatrixType>
static void lunchMeatMask(MatrixType& x)
  {
    int row, col;
    for(row = 0; row < LUNCH_MEAT_ROWS; row++)
      {
        for(col = 0; col < LUNCH_MEAT_COLUMNS; col++)
          {
            if(!lunchMeatValidCell(row, col))
              x.col(row * LUNCH_MEAT_COLUMNS + col).setZero();
          }
      }

    return;
  }

static float lunchMeatForward(const float* input)
  {
    unsigned int block;
    float* oldCurrent;
    float* current  = lunchMeatActivationA;
    float* scratch1 = lunchMeatActivationB;
    float* scratch2 = lunchMeatActivationC;

    lunchMeatStem(input, current);

    for(block = 0; block < LUNCH_MEAT_BLOCKS; block++)
      {
        const unsigned int k = lunchMeatKernelSizes[block];
        const unsigned int dw = depthwiseWeightFloats(k);
        const unsigned int pw = pointwiseWeightFloats;
        const unsigned int c = LUNCH_MEAT_CHANNELS;
        const float* base = lunchMeatWeights + lunchMeatBlockOffsets[block];
                                                                    //  PyTorch tensor order within each block:
        const float* dw1w = base;                                   //  - depthwise1.weight
        const float* dw1b = dw1w + dw;                              //  - depthwise1.bias
        const float* pw1w = dw1b + c;                               //  - pointwise1.weight
        const float* pw1b = pw1w + pw;                              //  - pointwise1.bias
        const float* dw2w = pw1b + c;                               //  - depthwise2.weight
        const float* dw2b = dw2w + dw;                              //  - depthwise2.bias
        const float* pw2w = dw2b + c;                               //  - pointwise2.weight
        const float* pw2b = pw2w + pw;                              //  - pointwise2.bias

        if(k == 3)
          lunchMeatDepthwise<3>(current, scratch1, dw1w, dw1b);
        else
          lunchMeatDepthwise<5>(current, scratch1, dw1w, dw1b);

        lunchMeatPointwise(scratch1, scratch2, pw1w, pw1b);

        if(k == 3)
          lunchMeatDepthwise<3>(scratch2, scratch1, dw2w, dw2b);
        else
          lunchMeatDepthwise<5>(scratch2, scratch1, dw2w, dw2b);

        lunchMeatPointwiseResidual(scratch1, scratch2, current, pw2w, pw2b);
                                                                    //  Preserve the residual until the block is complete.
        oldCurrent = current;
        current = scratch2;
        scratch2 = oldCurrent;
      }

    lunchMeatHiddenLayer(current);
    return lunchMeatValueHead();
  }

static void lunchMeatStem(const float* input, float* output)
  {
    Eigen::Map<const InputMatrix> x(input);
    Eigen::Map<const StemWeightMatrix> w(lunchMeatWeights + LUNCH_MEAT_STEM_WEIGHT_OFFSET);
    Eigen::Map<const Bias32> b(lunchMeatWeights + LUNCH_MEAT_STEM_BIAS_OFFSET);
    Eigen::Map<ActivationMatrix> y(output);

    InputMatrix maskedInput = x;                                    //  Do not modify the caller's input buffer.
    lunchMeatMask(maskedInput);
    y.noalias() = w * maskedInput;
    y.colwise() += b;
    y.array() = y.array().max(0.0f);                                //  ReLU.
    lunchMeatMask(y);

    return;
  }

/* PyTorch Conv2d is cross-correlation, not a flipped mathematical convolution.
   Keep the full square weight stride, but skip taps outside the hexagonal disk.
   Prior layers have already zeroed invalid input cells. */
template<int KernelSize>
static void lunchMeatDepthwise(const float* input, float* output, const float* weights, const float* bias)
  {
    static_assert(KernelSize == 3 || KernelSize == 5, "Expected Hex-7 or Hex-19");
    constexpr int radius = KernelSize / 2;
    int channel, row, col, kr, kc, dy, dx, ir, ic;
    float sum;

    for(channel = 0; channel < LUNCH_MEAT_CHANNELS; channel++)
      {
        const float* x = input + channel * LUNCH_MEAT_SQUARES;
        const float* w = weights + channel * KernelSize * KernelSize;
        float* y = output + channel * LUNCH_MEAT_SQUARES;

        for(row = 0; row < LUNCH_MEAT_ROWS; row++)
          {
            for(col = 0; col < LUNCH_MEAT_COLUMNS; col++)
              {
                if(!lunchMeatValidCell(row, col))
                  {
                    y[row * LUNCH_MEAT_COLUMNS + col] = 0.0f;
                    continue;
                  }

                sum = bias[channel];
                for(kr = 0; kr < KernelSize; kr++)
                  {
                    dy = kr - radius;
                    ir = row + dy;
                    if(ir < 0 || ir >= LUNCH_MEAT_ROWS)
                      continue;

                    for(kc = 0; kc < KernelSize; kc++)
                      {
                        dx = kc - radius;
                        if(dx - dy < -radius || dx - dy > radius)   //  Hexagonal kernel mask.
                          continue;

                        ic = col + dx;
                        if(ic < 0 || ic >= LUNCH_MEAT_COLUMNS)
                          continue;

                        sum += x[ir * LUNCH_MEAT_COLUMNS + ic] * w[kr * KernelSize + kc];
                      }
                  }

                y[row * LUNCH_MEAT_COLUMNS + col] = sum > 0.0f ? sum : 0.0f;
              }
          }
      }

    return;
  }

static void lunchMeatPointwise(const float* input, float* output, const float* weights, const float* bias)
  {
    Eigen::Map<const ActivationMatrix> x(input);
    Eigen::Map<const PointwiseWeightMatrix> w(weights);
    Eigen::Map<const Bias32> b(bias);
    Eigen::Map<ActivationMatrix> y(output);

    y.noalias() = w * x;
    y.colwise() += b;
    y.array() = y.array().max(0.0f);                                //  ReLU.
    lunchMeatMask(y);

    return;
  }

static void lunchMeatPointwiseResidual(const float* input, float* output, const float* residual, const float* weights, const float* bias)
  {
    Eigen::Map<const ActivationMatrix> x(input);
    Eigen::Map<const ActivationMatrix> r(residual);
    Eigen::Map<const PointwiseWeightMatrix> w(weights);
    Eigen::Map<const Bias32> b(bias);
    Eigen::Map<ActivationMatrix> y(output);

    y.noalias() = w * x;
    y.colwise() += b;
    lunchMeatMask(y);                                               //  No ReLU before adding the residual.
    y += r;
    y.array() = y.array().max(0.0f);                                //  ReLU.
    lunchMeatMask(y);

    return;
  }

static void lunchMeatHiddenLayer(const float* input)
  {
    Eigen::Map<const FlatVector> x(input);                          //  Channel-first flattening, as in PyTorch.
    Eigen::Map<const HiddenWeightMatrix> w(lunchMeatWeights + LUNCH_MEAT_HIDDEN_WEIGHT_OFFSET);
    Eigen::Map<const HiddenVector> b(lunchMeatWeights + LUNCH_MEAT_HIDDEN_BIAS_OFFSET);
    Eigen::Map<HiddenVector> y(lunchMeatHidden);

    y.noalias() = w * x;
    y += b;
    y.array() = y.array().max(0.0f);                                //  ReLU.

    return;
  }

static float lunchMeatValueHead(void)
  {
    Eigen::Map<const HiddenVector> hidden(lunchMeatHidden);
    Eigen::Map<const HiddenVector> weights(lunchMeatWeights + LUNCH_MEAT_VALUE_WEIGHT_OFFSET);
    float raw = weights.dot(hidden) + lunchMeatWeights[LUNCH_MEAT_VALUE_BIAS_OFFSET];

    return tanhf(raw);
  }
