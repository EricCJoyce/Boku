#ifndef __ZOBRIST_H
#define __ZOBRIST_H

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define ZHASH_TABLE_SIZE    241

#define _PURPLE_TILE       0x01
#define _BLUE_TILE         0x02

#define P_A1                  0
#define P_B1                  1
#define P_C1                  2
#define P_D1                  3
#define P_E1                  4
#define P_A2                  5
#define P_B2                  6
#define P_C2                  7
#define P_D2                  8
#define P_E2                  9
#define P_F2                 10
#define P_A3                 11
#define P_B3                 12
#define P_C3                 13
#define P_D3                 14
#define P_E3                 15
#define P_F3                 16
#define P_G3                 17
#define P_A4                 18
#define P_B4                 19
#define P_C4                 20
#define P_D4                 21
#define P_E4                 22
#define P_F4                 23
#define P_G4                 24
#define P_H4                 25
#define P_A5                 26
#define P_B5                 27
#define P_C5                 28
#define P_D5                 29
#define P_E5                 30
#define P_F5                 31
#define P_G5                 32
#define P_H5                 33
#define P_I5                 34
#define P_A6                 35
#define P_B6                 36
#define P_C6                 37
#define P_D6                 38
#define P_E6                 39
#define P_F6                 40
#define P_G6                 41
#define P_H6                 42
#define P_I6                 43
#define P_J6                 44
#define P_B7                 45
#define P_C7                 46
#define P_D7                 47
#define P_E7                 48
#define P_F7                 49
#define P_G7                 50
#define P_H7                 51
#define P_I7                 52
#define P_J7                 53
#define P_C8                 54
#define P_D8                 55
#define P_E8                 56
#define P_F8                 57
#define P_G8                 58
#define P_H8                 59
#define P_I8                 60
#define P_J8                 61
#define P_D9                 62
#define P_E9                 63
#define P_F9                 64
#define P_G9                 65
#define P_H9                 66
#define P_I9                 67
#define P_J9                 68
#define P_E10                69
#define P_F10                70
#define P_G10                71
#define P_H10                72
#define P_I10                73
#define P_J10                74
#define P_F11                75
#define P_G11                76
#define P_H11                77
#define P_I11                78
#define P_J11                79

#define B_A1                 80
#define B_B1                 81
#define B_C1                 82
#define B_D1                 83
#define B_E1                 84
#define B_A2                 85
#define B_B2                 86
#define B_C2                 87
#define B_D2                 88
#define B_E2                 89
#define B_F2                 90
#define B_A3                 91
#define B_B3                 92
#define B_C3                 93
#define B_D3                 94
#define B_E3                 95
#define B_F3                 96
#define B_G3                 97
#define B_A4                 98
#define B_B4                 99
#define B_C4                100
#define B_D4                101
#define B_E4                102
#define B_F4                103
#define B_G4                104
#define B_H4                105
#define B_A5                106
#define B_B5                107
#define B_C5                108
#define B_D5                109
#define B_E5                110
#define B_F5                111
#define B_G5                112
#define B_H5                113
#define B_I5                114
#define B_A6                115
#define B_B6                116
#define B_C6                117
#define B_D6                118
#define B_E6                119
#define B_F6                120
#define B_G6                121
#define B_H6                122
#define B_I6                123
#define B_J6                124
#define B_B7                125
#define B_C7                126
#define B_D7                127
#define B_E7                128
#define B_F7                129
#define B_G7                130
#define B_H7                131
#define B_I7                132
#define B_J7                133
#define B_C8                134
#define B_D8                135
#define B_E8                136
#define B_F8                137
#define B_G8                138
#define B_H8                139
#define B_I8                140
#define B_J8                141
#define B_D9                142
#define B_E9                143
#define B_F9                144
#define B_G9                145
#define B_H9                146
#define B_I9                147
#define B_J9                148
#define B_E10               149
#define B_F10               150
#define B_G10               151
#define B_H10               152
#define B_I10               153
#define B_J10               154
#define B_F11               155
#define B_G11               156
#define B_H11               157
#define B_I11               158
#define B_J11               159

#define X_A1                160
#define X_B1                161
#define X_C1                162
#define X_D1                163
#define X_E1                164
#define X_A2                165
#define X_B2                166
#define X_C2                167
#define X_D2                168
#define X_E2                169
#define X_F2                170
#define X_A3                171
#define X_B3                172
#define X_C3                173
#define X_D3                174
#define X_E3                175
#define X_F3                176
#define X_G3                177
#define X_A4                178
#define X_B4                179
#define X_C4                180
#define X_D4                181
#define X_E4                182
#define X_F4                183
#define X_G4                184
#define X_H4                185
#define X_A5                186
#define X_B5                187
#define X_C5                188
#define X_D5                189
#define X_E5                190
#define X_F5                191
#define X_G5                192
#define X_H5                193
#define X_I5                194
#define X_A6                195
#define X_B6                196
#define X_C6                197
#define X_D6                198
#define X_E6                199
#define X_F6                200
#define X_G6                201
#define X_H6                202
#define X_I6                203
#define X_J6                204
#define X_B7                205
#define X_C7                206
#define X_D7                207
#define X_E7                208
#define X_F7                209
#define X_G7                210
#define X_H7                211
#define X_I7                212
#define X_J7                213
#define X_C8                214
#define X_D8                215
#define X_E8                216
#define X_F8                217
#define X_G8                218
#define X_H8                219
#define X_I8                220
#define X_J8                221
#define X_D9                222
#define X_E9                223
#define X_F9                224
#define X_G9                225
#define X_H9                226
#define X_I9                227
#define X_J9                228
#define X_E10               229
#define X_F10               230
#define X_G10               231
#define X_H10               232
#define X_I10               233
#define X_J10               234
#define X_F11               235
#define X_G11               236
#define X_H11               237
#define X_I11               238
#define X_J11               239

#define PURPLE_TO_MOVE      240

/**************************************************************************************************
 Typedefs  */


/**************************************************************************************************
 Prototypes  */


/**************************************************************************************************
 Globals  */

/* Because it indexes into "zobristHashBuffer", the hash function is defined in negamax.cpp. */

#endif