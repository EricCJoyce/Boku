#ifndef __TRANSPOSITION_H
#define __TRANSPOSITION_H

#include <cmath>                                                    /* Needed for std::isfinite(). */
#include <string.h>                                                 /* Needed for memcpy(). */

#define _MOVE_BYTE_SIZE                2                            /* Number of bytes needed to store a Move structure. */
#define _NONE                         80                            /* Don't include gamestate just to get a constant. */

#define _TRANSPO_RECORD_BYTE_SIZE     17                            /* Number of bytes needed to store a TranspoRecord object. */
#define _TRANSPO_TABLE_SIZE       524288                            /* Number of TranspoRecords, each _TRANSPO_RECORD_BYTE_SIZE bytes.
                                                                       524,288 = 2^19.
                                                                       1 + _TRANSPO_TABLE_SIZE * _TRANSPO_RECORD_BYTE_SIZE is about 8.5 MiB,
                                                                       deemed sensible for Mobile/Tablets */
#define _TRANSPO_BUCKET_SIZE           4                            /* Number of records in each bucket. */
#define _TRANSPO_BUCKET_COUNT         (_TRANSPO_TABLE_SIZE / _TRANSPO_BUCKET_SIZE)
static_assert(_TRANSPO_TABLE_SIZE % _TRANSPO_BUCKET_SIZE == 0, "Incomplete TT bucket.");
static_assert(_TRANSPO_RECORD_BYTE_SIZE == 8 + _MOVE_BYTE_SIZE + 1 + 4 + 1 + 1, "Incorrect serialized TT record width.");

#define _TRANSPO_AGE_THRESHOLD        40                            /* Old enough to be replaced. */

#define NODE_TYPE_NONE                 0                            /* No entry. */
#define NODE_TYPE_PV                   1                            /* Score is exact. */
#define NODE_TYPE_ALL                  2                            /* Score is an upper bound. */
#define NODE_TYPE_CUT                  3                            /* Score is a lower bound. */

/**************************************************************************************************
 Typedefs  */

typedef struct TranspoRecordType                                    //  SERIALIZED TOTAL: 17 = _TRANSPO_RECORD_BYTE_SIZE
  {
    unsigned long long lock;                                        //  (8 bytes) A copy of the Zobrist hash to match against.
                                                                    //            (MUCH cheaper than storing the game state's bytes!)
    unsigned char bestMove[_MOVE_BYTE_SIZE];                        //  (2 bytes) The best move for this record, stored as a byte array.
    signed char depth;                                              //  (1 byte)  Search depth ratifying this record.
                                                                    //            Positive = ordinary search;
                                                                    //            0/-1/... = successive quiescence depths.
    float score;                                                    //  (4 bytes) 32 bits are plenty.
    unsigned char type;                                             //  (1 byte)  In {NODE_TYPE_NONE, NODE_TYPE_PV, NODE_TYPE_ALL, NODE_TYPE_CUT} as
                                                                    //            score is exact, an upper bound, or lower bound, respectively.
    unsigned char age;                                              //  (1 byte)  Used to determine when a record should be removed.
                                                                    //            If age == 0, then this entry is free to be overwritten.
  } TranspoRecord;

/**************************************************************************************************
 Prototypes  */

bool fetchRecord(unsigned int, TranspoRecord*);
unsigned char getGeneration(void);
void incGeneration(void);
unsigned int hashIndex(unsigned long long);
unsigned int generationAge(unsigned char, unsigned char);
bool probeTranspoRecord(unsigned int, unsigned long long, TranspoRecord*, unsigned int*);
void invalidateTranspoRecord(unsigned int);
void storeTranspoRecord(unsigned int, TranspoRecord*);
void serializeTranspoRecord(TranspoRecord*, unsigned char*);
void deserializeTranspoRecord(unsigned char*, TranspoRecord*);

/**************************************************************************************************
 Globals  */
                                                                    //  8,912,897 bytes = 1 + 524,288 * 17.
                                                                    //  Global array containing the serialized transposition table:
                                                                    //  Generation-Byte + _TRANSPO_RECORD_BYTE_SIZE * _TRANSPO_TABLE_SIZE.
unsigned char transpositionTableBuffer[1 + _TRANSPO_TABLE_SIZE * _TRANSPO_RECORD_BYTE_SIZE];

/**************************************************************************************************
 Functions  */

/* Load whatever is at the given index and return whether its 'age' field is greater than zero. */
bool fetchRecord(unsigned int index, TranspoRecord* ttRecord)
  {
    deserializeTranspoRecord(1 + transpositionTableBuffer + index * _TRANSPO_RECORD_BYTE_SIZE, ttRecord);
    return (ttRecord->age > 0);
  }

/* The first byte of the transposition table's byte array is the "generation" for all records created at a given time. */
unsigned char getGeneration(void)
  {
    return transpositionTableBuffer[0];
  }

/* Enforce wrap-around from 255 to 1. */
void incGeneration(void)
  {
    if(transpositionTableBuffer[0] == 255)
      {
                                                                    //  At roll-over, nuke the table.
        memset(transpositionTableBuffer + 1, 0, sizeof(transpositionTableBuffer) - 1);
        transpositionTableBuffer[0] = 1;                            //  Roll over to 1 because 0 means "empty slot".
      }
    else
      transpositionTableBuffer[0]++;
    return;
  }

/* Return the first record index of the bucket assigned to this hash. */
unsigned int hashIndex(unsigned long long h)
  {
    return (h % _TRANSPO_BUCKET_COUNT) * _TRANSPO_BUCKET_SIZE;
  }

/* Encode the given TranspoRecord to the given byte array.
   When "buffer" is the global byte array "transpositionTableBuffer", it is at an offset into that array, treated locally. */
void serializeTranspoRecord(TranspoRecord* ttRecord, unsigned char* buffer)
  {
    unsigned int i = 0;

    memcpy(buffer + i, &ttRecord->lock, 8);                         //  Copy lock, as bytes, to serial buffer.
    i += 8;

    memcpy(buffer + i, ttRecord->bestMove, _MOVE_BYTE_SIZE);        //  Copy best-move's byte array to the serial buffer.
    i += _MOVE_BYTE_SIZE;

    memcpy(buffer + i, &ttRecord->depth, 1);                        //  Copy the depth to the serial buffer.
    i++;

    memcpy(buffer + i, &ttRecord->score, 4);                        //  Copy score, as bytes, to serial buffer.
    i += 4;

    buffer[i++] = ttRecord->type;                                   //  Copy the node's type to the serial buffer.
    buffer[i++] = ttRecord->age;                                    //  Copy the node's age to the serial buffer.

    return;
  }

/* Decode, from the given byte array, a TranspoRecord.
   When "buffer" is the global byte array "transpositionTableBuffer", it is at an offset into that array, treated locally. */
void deserializeTranspoRecord(unsigned char* buffer, TranspoRecord* ttRecord)
  {
    unsigned int i = 0;

    memcpy(&ttRecord->lock, buffer + i, 8);                         //  Restore the lock to the TranspoRecord.
    i += 8;

    memcpy(ttRecord->bestMove, buffer + i, _MOVE_BYTE_SIZE);        //  Restore bestMove to the TranspoRecord.
    i += _MOVE_BYTE_SIZE;

    memcpy(&ttRecord->depth, buffer + i, 1);                        //  Restore depth to the TranspoRecord.
    i++;

    memcpy(&ttRecord->score, buffer + i, 4);                        //  Restore score to the TranspoRecord.
    i += 4;

    ttRecord->type = buffer[i++];                                   //  Restore type to the TranspoRecord.
    ttRecord->age = buffer[i++];                                    //  Restore age to the TranspoRecord.

    return;
  }

/* Age zero denotes an unused slot. Generations run from 1 to 255. */
unsigned int generationAge(unsigned char current, unsigned char stored)
  {
    if(stored == 0)
      return 255;
    if(current >= stored)
      return current - stored;
    return (255u - stored) + current;
  }

/* Scan only this bucket. An empty slot does not imply that subsequent slots are empty.
   Return the actual record index separately; the node retains its bucket's first index. */
bool probeTranspoRecord(unsigned int bucket, unsigned long long lock, TranspoRecord* record, unsigned int* index)
  {
    unsigned int i;
    for(i = bucket; i < bucket + _TRANSPO_BUCKET_SIZE; i++)
      {
        if(fetchRecord(i, record) && record->lock == lock && record->type >= NODE_TYPE_PV && record->type <= NODE_TYPE_CUT && std::isfinite(record->score))
          {
            *index = i;
            record->age = getGeneration();                          //  Refresh the matching record, not the other bucket entries.
            serializeTranspoRecord(record, transpositionTableBuffer + 1 + i * _TRANSPO_RECORD_BYTE_SIZE);
            return true;
          }
      }
    return false;
  }

/* Discard an unusable record. Other records in this bucket remain reachable. */
void invalidateTranspoRecord(unsigned int index)
  {
    memset(transpositionTableBuffer + 1 + index * _TRANSPO_RECORD_BYTE_SIZE, 0, _TRANSPO_RECORD_BYTE_SIZE);
  }

/* For the same position, prefer deeper results, exact results at equal depth, and stronger bounds of the same kind.
   Do not attach a different move to a retained score. */
static bool strongerTranspoRecord(const TranspoRecord* candidate, const TranspoRecord* old)
  {
    if(old->type < NODE_TYPE_PV || old->type > NODE_TYPE_CUT || !std::isfinite(old->score))
      return true;
    if(candidate->depth != old->depth)
      return candidate->depth > old->depth;
    if(candidate->type == NODE_TYPE_PV)
      return true;
    if(old->type == NODE_TYPE_PV)
      return false;
    if(candidate->type == NODE_TYPE_CUT && old->type == NODE_TYPE_CUT)
      return candidate->score > old->score;
    if(candidate->type == NODE_TYPE_ALL && old->type == NODE_TYPE_ALL)
      return candidate->score < old->score;
    return true;                                                    //  Different bound kinds at equal depth.
  }

/* Choose a slot NOW, after the descendants have been searched.
   Prefer a matching lock, an unused slot, a stale record, then the weakest live record.
   Within a class: shallower depth first, then non-exact records, then older generation. */
void storeTranspoRecord(unsigned int bucket, TranspoRecord* candidate)
  {
    TranspoRecord old;
    unsigned int i, empty, victim, age, victimAge;
    unsigned char generation = getGeneration();
    signed char victimDepth = 0;
    bool victimExact = false;
    bool stale, victimStale = false, exact;

    if(generation == 0)                                             //  Zero is reserved for unused records.
      {
        incGeneration();
        generation = getGeneration();
      }
    candidate->age = generation;
    empty = victim = _TRANSPO_TABLE_SIZE;                           //  Sentinel: no slot chosen yet.
    victimAge = 0;

    for(i = bucket; i < bucket + _TRANSPO_BUCKET_SIZE; i++)
      {
        if(!fetchRecord(i, &old))
          {
            if(empty == _TRANSPO_TABLE_SIZE)
              empty = i;
            continue;                                               //  Still look for a matching lock later in the bucket.
          }
        if(old.lock == candidate->lock)
          {
            if(strongerTranspoRecord(candidate, &old))
              serializeTranspoRecord(candidate, transpositionTableBuffer + 1 + i * _TRANSPO_RECORD_BYTE_SIZE);
            else
              {
                old.age = generation;                               //  Keep stronger information, but refresh its age.
                serializeTranspoRecord(&old, transpositionTableBuffer + 1 + i * _TRANSPO_RECORD_BYTE_SIZE);
              }
            return;
          }
        if(old.type < NODE_TYPE_PV || old.type > NODE_TYPE_CUT || !std::isfinite(old.score))
          {
            if(empty == _TRANSPO_TABLE_SIZE)
              empty = i;                                            //  Invalid information is as disposable as an empty slot.
            continue;
          }
        age = generationAge(generation, old.age);
        stale = (age >= _TRANSPO_AGE_THRESHOLD);
        exact = (old.type == NODE_TYPE_PV);
        if(victim == _TRANSPO_TABLE_SIZE || (stale && !victimStale) ||
           (stale == victimStale && (old.depth < victimDepth || (old.depth == victimDepth && ((!exact && victimExact) || (exact == victimExact && age > victimAge))))))
          {
            victim = i;
            victimAge = age;
            victimDepth = old.depth;
            victimExact = exact;
            victimStale = stale;
          }
      }
    i = (empty != _TRANSPO_TABLE_SIZE) ? empty : victim;
    serializeTranspoRecord(candidate, transpositionTableBuffer + 1 + i * _TRANSPO_RECORD_BYTE_SIZE);
  }

#endif
