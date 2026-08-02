/* STAGE 1 · E4 — a REAL bit-level zeta_k codec, so the decode rate is measured not assumed.
 *
 * WHY C. Section D of stage1_complete measured how many BITS zeta_4 would use and honestly
 * labelled it "an upper bound on throughput, not a decode benchmark" — it never touched a bit.
 * That mattered because the plan promotes MLP >= 10 to a CORRECTNESS CONTRACT on the strength of
 * Elias-Fano's saving being "only affordable at that concurrency", and a contract resting on an
 * unmeasured number is a guess with a strong name.
 *
 * Bit-level decoding is inherently SERIAL within a list: you cannot know where value i+1 starts
 * until you have decoded value i. numpy cannot express that, and a Python loop would measure
 * CPython rather than the codec. So the codec is written in the kind of language the engine would
 * actually be built in, and the number it produces is the real one.
 *
 * zeta_k (Boldi-Vigna). For x >= 1 let h = floor(log2(x+1)/k). Emit h zero bits then a 1
 * (unary h+1), then x+1 - 2^(hk) in minimal binary over the interval [2^(hk), 2^((h+1)k)).
 * Minimal binary spends `s` bits on the first 2^ceil(s) - span values and s+1 on the rest, which
 * is where zeta beats a flat binary suffix on a power-law distribution.
 *
 *   cc -O3 -shared -fPIC -o libzeta.dylib tools/zeta_codec.c
 */
#include <stdint.h>
#include <string.h>

/* ---- bit writer ---------------------------------------------------------- */
typedef struct { uint8_t *buf; uint64_t bit; } W;

static inline void put_bits(W *w, uint64_t v, int n) {
    /* MSB-first, which is what makes the unary prefix self-delimiting on read. */
    for (int i = n - 1; i >= 0; i--) {
        uint64_t b = (v >> i) & 1ULL;
        if (b) w->buf[w->bit >> 3] |= (uint8_t)(0x80u >> (w->bit & 7));
        w->bit++;
    }
}

/* ---- bit reader ---------------------------------------------------------- */
typedef struct { const uint8_t *buf; uint64_t bit; } R;

static inline uint64_t get_bits(R *r, int n) {
    uint64_t v = 0;
    for (int i = 0; i < n; i++) {
        v = (v << 1) | ((r->buf[r->bit >> 3] >> (7 - (r->bit & 7))) & 1u);
        r->bit++;
    }
    return v;
}

static inline int msb64(uint64_t x) { return 63 - __builtin_clzll(x); }

/* number of bits in the minimal-binary suffix for interval size `span` */
static inline int min_bin_bits(uint64_t span) { return span <= 1 ? 0 : msb64(span - 1) + 1; }

/* ---- encode -------------------------------------------------------------- */
/* Returns total bits written. `out` must be zeroed and large enough. */
uint64_t zeta_encode(const uint32_t *vals, uint64_t n, int k, uint8_t *out) {
    W w = { out, 0 };
    for (uint64_t i = 0; i < n; i++) {
        uint64_t x = (uint64_t)vals[i] + 1;          /* codes are defined for x >= 1 */
        int h = msb64(x) / k;
        uint64_t lo = 1ULL << (h * k);
        uint64_t span = (1ULL << ((h + 1) * k)) - lo;
        uint64_t rest = x - lo;
        put_bits(&w, 0, h);                          /* unary h+1 */
        put_bits(&w, 1, 1);
        int s = min_bin_bits(span);
        /* minimal binary: the first (2^s - span) values take s-1 bits, the rest take s */
        uint64_t fold = (1ULL << s) - span;
        if (s > 0) {
            if (rest < fold) put_bits(&w, rest, s - 1);
            else             put_bits(&w, rest + fold, s);
        }
    }
    return w.bit;
}

/* ---- one value, the shared inner loop ------------------------------------ */
static inline uint32_t decode_one(R *r, int k) {
    int h = 0;
    while (get_bits(r, 1) == 0) h++;                 /* unary h+1 */
    uint64_t lo = 1ULL << (h * k);
    uint64_t span = (1ULL << ((h + 1) * k)) - lo;
    int s = min_bin_bits(span);
    uint64_t rest = 0;
    if (s > 0) {
        uint64_t fold = (1ULL << s) - span;
        rest = get_bits(r, s - 1);
        if (rest >= fold) rest = ((rest << 1) | get_bits(r, 1)) - fold;
    }
    return (uint32_t)(lo + rest - 1);
}

/* ---- decode -------------------------------------------------------------- */
/* SEQUENTIAL: one list, one cursor. This is the honest shape — you cannot know where value i+1
 * begins until value i is decoded, which is exactly why the design needs many lists IN FLIGHT
 * rather than a faster inner loop. */
uint64_t zeta_decode(const uint8_t *in, uint64_t n, int k, uint32_t *out) {
    R r = { in, 0 };
    for (uint64_t i = 0; i < n; i++) out[i] = decode_one(&r, k);
    return r.bit;
}

/* ---- decode with MEMORY-LEVEL PARALLELISM -------------------------------- */
/* `streams` independent cursors advanced round-robin: many adjacency lists decoded concurrently,
 * each still serial in itself. That is what the real workload looks like, and it is the ONLY way
 * a serial bit decoder overlaps its own dependent loads. If interleaving does not beat the
 * sequential rate, the MLP >= 10 contract buys nothing and should be dropped from the plan
 * rather than defended.
 *
 * out_off[s] is where stream s writes; bit_off[s] is where it reads. */
uint64_t zeta_decode_mlp(const uint8_t *in, const uint64_t *bit_off, const uint64_t *counts,
                         int streams, int k, uint32_t *out, const uint64_t *out_off) {
    enum { MAX_S = 64 };
    R r[MAX_S];
    uint64_t left[MAX_S], w[MAX_S], produced = 0;
    if (streams > MAX_S) streams = MAX_S;
    for (int s = 0; s < streams; s++) {
        r[s].buf = in; r[s].bit = bit_off[s];
        left[s] = counts[s]; w[s] = out_off[s];
    }
    for (;;) {
        int active = 0;
        for (int s = 0; s < streams; s++) {
            if (left[s] == 0) continue;
            active = 1;
            out[w[s]++] = decode_one(&r[s], k);      /* one value per stream, then move on */
            left[s]--;
            produced++;
        }
        if (!active) break;
    }
    return produced;
}
