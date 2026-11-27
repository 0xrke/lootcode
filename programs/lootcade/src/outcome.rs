//! Pure outcome function (normative algorithm, docs/INTERFACE.md §2.14).
//!
//! ```text
//! for k in 0..pending:
//!   h = sha256(randomness ‖ [k as u8]);  a = u64_le(h[0..8]);  b = u64_le(h[8..16])
//!   T = Σ remaining[i]
//!   if T == 0: sold_out = true; break
//!   BOX:   if CLAW and (a % 10000) >= grip_bps: LOSE  else weighted pick by remaining with x = b % T
//!   FIXED: x = a % 10000 over cumulative odds_bps; depleted / out of range = LOSE
//!   win → remaining[code] -= 1
//! if no prize is drawable (BOX: remaining > 0; FIXED: remaining > 0 and odds_bps > 0): sold_out = true
//! ```
//! The TS SDK (`resolveOutcomes`) mirrors this exactly.
use crate::constants::{BPS, KIND_CLAW, LOSE, MAX_PULLS_PER_REQUEST, ODDS_BOX};

pub const MAX_PULLS: usize = MAX_PULLS_PER_REQUEST as usize;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Outcomes {
    /// codes[0..count]: prize index or LOSE, in pull order.
    pub codes: [u8; MAX_PULLS],
    /// Number of pulls actually resolved (consumed). < pending only when sold out mid-batch.
    pub count: u8,
    /// Number of non-LOSE codes.
    pub wins: u8,
    /// Σ remaining == 0 after this batch (or a pull found it empty).
    pub sold_out: bool,
}

/// Draw the two 64-bit words for pull `k`.
#[inline(always)]
pub fn draw_words(randomness: &[u8; 32], k: u8) -> (u64, u64) {
    let h = solana_sha256_hasher::hashv(&[randomness.as_ref(), &[k]]).to_bytes();
    let mut a = [0u8; 8];
    let mut b = [0u8; 8];
    a.copy_from_slice(&h[0..8]);
    b.copy_from_slice(&h[8..16]);
    (u64::from_le_bytes(a), u64::from_le_bytes(b))
}

/// Resolve `pending` pulls. `odds_bps` and `remaining` are index-aligned with the machine's
/// prizes and have the same length (= prizes.len()). `remaining` is decremented in place.
/// Never panics: all arithmetic is checked or bounded (Σ remaining ≤ 32 × u16::MAX fits u64).
pub fn resolve_outcomes(
    randomness: &[u8; 32],
    pending: u8,
    kind: u8,
    odds_mode: u8,
    grip_bps: u16,
    odds_bps: &[u16],
    remaining: &mut [u16],
) -> Outcomes {
    let n = remaining.len().min(odds_bps.len());
    let pending = (pending as usize).min(MAX_PULLS);
    let mut out = Outcomes { codes: [LOSE; MAX_PULLS], count: 0, wins: 0, sold_out: false };

    for k in 0..pending {
        let (a, b) = draw_words(randomness, k as u8);
        let total: u64 = remaining[..n].iter().map(|&r| r as u64).sum();
        if total == 0 {
            out.sold_out = true;
            break;
        }
        let mut code = LOSE;
        if odds_mode == ODDS_BOX {
            let caught = !(kind == KIND_CLAW && (a % BPS as u64) >= grip_bps as u64);
            if caught {
                let x = b % total;
                let mut cum: u64 = 0;
                for (i, &r) in remaining[..n].iter().enumerate() {
                    cum += r as u64;
                    if x < cum {
                        code = i as u8;
                        break;
                    }
                }
            }
        } else {
            let x = a % BPS as u64;
            let mut cum: u64 = 0;
            for (i, &o) in odds_bps[..n].iter().enumerate() {
                cum += o as u64;
                if x < cum {
                    code = if remaining[i] > 0 { i as u8 } else { LOSE };
                    break;
                }
            }
        }
        if code != LOSE {
            // code < n and remaining[code] > 0 by construction.
            remaining[code as usize] = remaining[code as usize].saturating_sub(1);
            out.wins += 1;
        }
        out.codes[k] = code;
        out.count += 1;
    }
    // Sold out = nothing left that a pull can still draw. In FIXED mode a prize with 0 bps can
    // never be drawn (add_prize/go_live reject it now; legacy machines may have one), so its
    // stock does not keep the machine selling guaranteed-losing pulls forever.
    let drawable = (0..n).any(|i| remaining[i] > 0 && (odds_mode == ODDS_BOX || odds_bps[i] > 0));
    if !drawable {
        out.sold_out = true;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::{KIND_GACHA, ODDS_FIXED};

    fn rnd(seed: u8) -> [u8; 32] {
        let mut r = [0u8; 32];
        for (i, x) in r.iter_mut().enumerate() {
            *x = seed.wrapping_mul(31).wrapping_add(i as u8);
        }
        r
    }

    #[test]
    fn box_gacha_always_wins_and_conserves_stock() {
        let odds = [0u16; 3];
        let mut rem = [3u16, 2, 1];
        let o = resolve_outcomes(&rnd(1), 4, KIND_GACHA, ODDS_BOX, BPS, &odds, &mut rem);
        assert_eq!(o.count, 4);
        assert_eq!(o.wins, 4);
        assert!(o.codes[..4].iter().all(|&c| c < 3));
        assert_eq!(rem.iter().map(|&r| r as u32).sum::<u32>(), 2);
        // Each code decremented its own prize.
        let mut counts = [0u16; 3];
        for &c in &o.codes[..4] {
            counts[c as usize] += 1;
        }
        assert_eq!([3 - counts[0], 2 - counts[1], 1 - counts[2]], rem);
        assert!(!o.sold_out);
    }

    #[test]
    fn box_gacha_is_deterministic_and_matches_manual_draw() {
        let odds = [0u16; 2];
        let mut rem = [5u16, 5];
        let r = rnd(9);
        let o = resolve_outcomes(&r, 1, KIND_GACHA, ODDS_BOX, BPS, &odds, &mut rem);
        let (_, b) = draw_words(&r, 0);
        let expected = if b % 10 < 5 { 0 } else { 1 };
        assert_eq!(o.codes[0], expected);
    }

    #[test]
    fn box_claw_grip_zero_like_always_loses() {
        // grip 1 bps: lose unless a % 10000 == 0.
        let odds = [0u16; 1];
        let mut rem = [10u16];
        let r = rnd(3);
        let o = resolve_outcomes(&r, 10, KIND_CLAW, ODDS_BOX, 1, &odds, &mut rem);
        assert_eq!(o.count, 10);
        for k in 0..10u8 {
            let (a, _) = draw_words(&r, k);
            let expect = if a % 10_000 < 1 { 0 } else { LOSE };
            assert_eq!(o.codes[k as usize], expect);
        }
        assert_eq!(rem[0] as u8 + o.wins, 10);
    }

    #[test]
    fn box_claw_grip_full_always_catches() {
        let odds = [0u16; 2];
        let mut rem = [5u16, 5];
        let o = resolve_outcomes(&rnd(4), 10, KIND_CLAW, ODDS_BOX, BPS, &odds, &mut rem);
        assert_eq!(o.wins, 10);
        assert!(o.sold_out);
    }

    #[test]
    fn box_claw_grip_partial_matches_formula() {
        let odds = [0u16; 1];
        let mut rem = [100u16];
        let r = rnd(5);
        let o = resolve_outcomes(&r, 10, KIND_CLAW, ODDS_BOX, 5_000, &odds, &mut rem);
        let mut wins = 0;
        for k in 0..10u8 {
            let (a, _) = draw_words(&r, k);
            let expect = if a % 10_000 >= 5_000 { LOSE } else { 0 };
            assert_eq!(o.codes[k as usize], expect);
            if expect == 0 {
                wins += 1;
            }
        }
        assert_eq!(o.wins, wins);
        assert_eq!(rem[0], 100 - wins as u16);
    }

    #[test]
    fn fixed_with_depleted_prize_loses() {
        // Prize 0 has 50% odds but is depleted; prize 1 (50%) has stock: draws on prize 0 lose.
        let odds = [5_000u16, 5_000];
        let mut rem = [0u16, 7];
        let r = rnd(6);
        let o = resolve_outcomes(&r, 5, KIND_GACHA, ODDS_FIXED, BPS, &odds, &mut rem);
        assert_eq!(o.count, 5);
        for k in 0..5u8 {
            let (a, _) = draw_words(&r, k);
            let expect = if a % 10_000 < 5_000 { LOSE } else { 1 };
            assert_eq!(o.codes[k as usize], expect);
        }
        assert!(!o.sold_out);
    }

    /// Audit fix: a legacy FIXED machine whose only stock left is a 0-bps prize can never pay
    /// out again; it must report sold out (so it can be ended and the stock withdrawn) instead
    /// of selling guaranteed-losing pulls forever.
    #[test]
    fn fixed_zero_odds_stock_counts_as_sold_out() {
        let odds = [10_000u16, 0];
        let mut rem = [0u16, 7];
        let o = resolve_outcomes(&rnd(6), 5, KIND_GACHA, ODDS_FIXED, BPS, &odds, &mut rem);
        assert_eq!(o.wins, 0);
        assert!(o.codes[..o.count as usize].iter().all(|&c| c == LOSE));
        assert_eq!(rem, [0, 7]);
        assert!(o.sold_out);
        // Winning the last drawable unit also flips it.
        let mut rem = [1u16, 7];
        let o = resolve_outcomes(&rnd(6), 1, KIND_GACHA, ODDS_FIXED, BPS, &odds, &mut rem);
        assert_eq!((o.wins, o.sold_out), (1, true));
    }

    #[test]
    fn fixed_out_of_range_is_lose_and_in_range_matches() {
        let odds = [2_500u16, 2_500];
        let mut rem = [50u16, 50];
        let r = rnd(7);
        let o = resolve_outcomes(&r, 10, KIND_GACHA, ODDS_FIXED, BPS, &odds, &mut rem);
        for k in 0..10u8 {
            let (a, _) = draw_words(&r, k);
            let x = a % 10_000;
            let expect = if x < 2_500 { 0 } else if x < 5_000 { 1 } else { LOSE };
            assert_eq!(o.codes[k as usize], expect);
        }
    }

    #[test]
    fn sold_out_mid_batch_leaves_rest_unconsumed() {
        let odds = [0u16; 2];
        let mut rem = [1u16, 2];
        let o = resolve_outcomes(&rnd(8), 10, KIND_GACHA, ODDS_BOX, BPS, &odds, &mut rem);
        assert_eq!(o.count, 3);
        assert_eq!(o.wins, 3);
        assert!(o.sold_out);
        assert_eq!(rem, [0, 0]);
        assert!(o.codes[3..].iter().all(|&c| c == LOSE));
    }

    #[test]
    fn fixed_sold_out_mid_batch() {
        let odds = [10_000u16];
        let mut rem = [2u16];
        let o = resolve_outcomes(&rnd(2), 5, KIND_GACHA, ODDS_FIXED, BPS, &odds, &mut rem);
        assert_eq!(o.count, 2);
        assert!(o.sold_out);
    }

    #[test]
    fn empty_machine_consumes_nothing() {
        let mut rem: [u16; 0] = [];
        let o = resolve_outcomes(&rnd(1), 3, KIND_GACHA, ODDS_BOX, BPS, &[], &mut rem);
        assert_eq!(o.count, 0);
        assert!(o.sold_out);
    }

    #[test]
    fn pending_is_clamped() {
        let odds = [0u16];
        let mut rem = [100u16];
        let o = resolve_outcomes(&rnd(1), 200, KIND_GACHA, ODDS_BOX, BPS, &odds, &mut rem);
        assert_eq!(o.count as usize, MAX_PULLS);
    }

    /// Fixed vector so the TS SDK can assert the same result (see programs/lootcade/README.md).
    #[test]
    fn reference_vector() {
        let r = [7u8; 32];
        let odds = [0u16; 3];
        let mut rem = [3u16, 2, 1];
        let o = resolve_outcomes(&r, 3, KIND_GACHA, ODDS_BOX, BPS, &odds, &mut rem);
        println!("reference_vector codes={:?} rem={:?}", &o.codes[..3], rem);
        let (a, b) = draw_words(&r, 0);
        println!("draw_words([7;32],0) a={a} b={b}");
    }
}
