//! Integration tests for the lootcade program on MagicSVM (LiteSVM fork that simulates the
//! base layer, an Ephemeral Rollup, the delegation program, the Magic program and the VRF
//! oracle in-process). Run with `bash scripts/test.sh` (builds the .so first).
#![allow(clippy::too_many_arguments)]

use anchor_lang::prelude::Pubkey;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use lootcade::{accounts as acc, instruction as ixs, CreateMachineArgs, PrizeArgs};
use lootcade::{Config, Machine, MachineState, Session};
use magicsvm::{MagicSVM, TransactionTarget};
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

const L1: TransactionTarget = TransactionTarget::Base;
const ER: TransactionTarget = TransactionTarget::Ephemeral;
const SOL: u64 = 1_000_000_000;
const LOSE: u8 = 255;

const SYSTEM: Pubkey = Pubkey::from_str_const("11111111111111111111111111111111");
const TOKEN: Pubkey = Pubkey::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM: Pubkey = Pubkey::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const VRF: Pubkey = Pubkey::from_str_const("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const EPH_QUEUE: Pubkey = Pubkey::from_str_const("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const MAGIC_PROGRAM: Pubkey = Pubkey::from_str_const("Magic11111111111111111111111111111111111111");
const TOKEN_METADATA: Pubkey = Pubkey::from_str_const("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const MAGIC_CONTEXT: Pubkey = Pubkey::from_str_const("MagicContext1111111111111111111111111111111");

fn a(p: Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
fn pk(k: &Keypair) -> Pubkey {
    Pubkey::new_from_array(k.pubkey().to_bytes())
}
fn ix(data: impl InstructionData, accs: impl ToAccountMetas) -> Instruction {
    Instruction {
        program_id: a(lootcade::ID),
        data: data.data(),
        accounts: accs
            .to_account_metas(None)
            .into_iter()
            .map(|m| AccountMeta { pubkey: a(m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable })
            .collect(),
    }
}
fn pda(seeds: &[&[u8]], program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(seeds, program).0
}
fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    pda(&[owner.as_ref(), TOKEN.as_ref(), mint.as_ref()], &ATA_PROGRAM)
}

struct Ok_ {
    #[allow(dead_code)]
    cu: u64,
    logs: Vec<String>,
}

/// Test harness: MagicSVM + program + admin/config + tUSDC faucet.
struct H {
    svm: MagicSVM,
    admin: Keypair,
    tusdc: Pubkey,
}

impl H {
    fn new() -> Self {
        let mut svm = MagicSVM::new();
        svm.add_program_from_file(
            a(lootcade::ID),
            concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/lootcade.so"),
        )
        .unwrap();
        // init_config is restricted to the devnet deployer key (INITIAL_ADMIN).
        let raw: Vec<u8> = serde_json::from_str(
            &std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../keys/deployer.json")).unwrap(),
        )
        .unwrap();
        let admin = Keypair::new_from_array(raw[..32].try_into().unwrap());
        assert_eq!(pk(&admin), lootcade::INITIAL_ADMIN);
        svm.airdrop(&admin.pubkey(), 100 * SOL).unwrap();
        let tusdc = pda(&[b"tusdc"], &lootcade::ID);
        let mut h = H { svm, admin, tusdc };
        let validator = Pubkey::new_from_array(h.svm.validator_identity().to_bytes());
        let admin_pk = pk(&h.admin);
        let admin = h.admin.insecure_clone();
        h.send(
            L1,
            &[&admin],
            vec![
                ix(
                    ixs::InitConfig { fee_bps: 500, treasury: admin_pk, default_validator: validator },
                    acc::InitConfig { admin: admin_pk, config: h.config(), system_program: SYSTEM },
                ),
                ix(
                    ixs::FaucetInit {},
                    acc::FaucetInit {
                        admin: admin_pk,
                        config: h.config(),
                        faucet_mint: h.tusdc,
                        token_program: TOKEN,
                        system_program: SYSTEM,
                    },
                ),
            ],
        )
        .unwrap();
        h
    }

    fn config(&self) -> Pubkey {
        pda(&[b"config"], &lootcade::ID)
    }

    fn user(&mut self, lamports: u64) -> Keypair {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), lamports).unwrap();
        k
    }

    fn send(&mut self, t: TransactionTarget, signers: &[&Keypair], ixs: Vec<Instruction>) -> Result<Ok_, String> {
        let bh = self.svm.latest_blockhash_for(t);
        let tx = Transaction::new(signers, Message::new(&ixs, Some(&signers[0].pubkey())), bh);
        let r = self.svm.send_transaction_to(t, tx);
        self.svm.expire_blockhash_for(t);
        match r {
            Ok(m) => Ok(Ok_ { cu: m.compute_units_consumed, logs: m.logs.clone() }),
            Err(f) => Err(format!("{:?}\n{}", f.err, f.meta.logs.join("\n"))),
        }
    }

    fn data(&self, t: TransactionTarget, key: Pubkey) -> Option<(Pubkey, Vec<u8>)> {
        self.svm
            .get_account_for(t, &a(key))
            .map(|x| (Pubkey::new_from_array(x.owner.to_bytes()), x.data))
    }
    fn get<T: AccountDeserialize>(&self, t: TransactionTarget, key: Pubkey) -> T {
        let (_, d) = self.data(t, key).expect("account missing");
        T::try_deserialize(&mut &d[..]).unwrap()
    }
    fn owner(&self, t: TransactionTarget, key: Pubkey) -> Option<Pubkey> {
        self.data(t, key).map(|x| x.0)
    }
    fn lamports(&self, key: Pubkey) -> u64 {
        self.svm.get_balance(&a(key)).unwrap_or(0)
    }
    fn token_balance(&self, key: Pubkey) -> u64 {
        match self.data(L1, key) {
            Some((_, d)) if d.len() >= 72 => u64::from_le_bytes(d[64..72].try_into().unwrap()),
            _ => 0,
        }
    }
    fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }
    fn set_time(&mut self, ts: i64) {
        let mut c = self.svm.get_sysvar::<Clock>();
        c.unix_timestamp = ts;
        self.svm.set_sysvar(&c);
    }

    fn faucet(&mut self, user: &Keypair, amount: u64) -> Result<Ok_, String> {
        let u = pk(user);
        let i = ix(
            ixs::Faucet { amount },
            acc::Faucet {
                user: u,
                faucet_mint: self.tusdc,
                user_token_account: ata(&u, &self.tusdc),
                token_program: TOKEN,
                associated_token_program: ATA_PROGRAM,
                system_program: SYSTEM,
            },
        );
        self.send(L1, &[user], vec![i])
    }

    /// Idempotent ATA creation instruction (client side, like the SDK does).
    fn create_ata_ix(payer: &Pubkey, owner: &Pubkey, mint: &Pubkey) -> Instruction {
        Instruction {
            program_id: a(ATA_PROGRAM),
            data: vec![1],
            accounts: vec![
                AccountMeta::new(a(*payer), true),
                AccountMeta::new(a(ata(owner, mint)), false),
                AccountMeta::new_readonly(a(*owner), false),
                AccountMeta::new_readonly(a(*mint), false),
                AccountMeta::new_readonly(a(SYSTEM), false),
                AccountMeta::new_readonly(a(TOKEN), false),
            ],
        }
    }

    fn machine_pda(creator: &Pubkey, id: u64) -> Pubkey {
        pda(&[b"machine", creator.as_ref(), &id.to_le_bytes()], &lootcade::ID)
    }
    fn vault_pda(machine: &Pubkey) -> Pubkey {
        pda(&[b"vault", machine.as_ref()], &lootcade::ID)
    }
    fn state_pda(machine: &Pubkey) -> Pubkey {
        pda(&[b"state", machine.as_ref()], &lootcade::ID)
    }
    fn session_pda(machine: &Pubkey, player: &Pubkey, nonce: u64) -> Pubkey {
        pda(&[b"session", machine.as_ref(), player.as_ref(), &nonce.to_le_bytes()], &lootcade::ID)
    }

    fn create_machine_ix(&self, creator: &Pubkey, args: CreateMachineArgs) -> (Pubkey, Instruction) {
        let machine = Self::machine_pda(creator, args.id);
        let payment_mint = (args.payment_mint != Pubkey::default()).then_some(args.payment_mint);
        let i = ix(
            ixs::CreateMachine { args },
            acc::CreateMachine {
                creator: *creator,
                config: self.config(),
                machine,
                vault: Self::vault_pda(&machine),
                system_program: SYSTEM,
                payment_mint,
            },
        );
        (machine, i)
    }

    fn add_prize_ix(creator: &Pubkey, machine: &Pubkey, p: PrizeArgs) -> Instruction {
        ix(ixs::AddPrize { args: p }, acc::EditPrizes { creator: *creator, machine: *machine })
    }

    fn fund_ix(&self, unfund: bool, creator: &Pubkey, machine: &Pubkey, index: u8, qty: u16, mint: Option<Pubkey>) -> Instruction {
        let vault = Self::vault_pda(machine);
        let accs = acc::FundPrize {
            creator: *creator,
            machine: *machine,
            vault,
            mint,
            creator_token_account: mint.map(|m| ata(creator, &m)),
            vault_token_account: mint.map(|m| ata(&vault, &m)),
            token_program: mint.map(|_| TOKEN),
            system_program: SYSTEM,
        };
        if unfund {
            ix(ixs::UnfundPrize { index, qty }, accs)
        } else {
            ix(ixs::FundPrize { index, qty }, accs)
        }
    }

    fn go_live_ixs(&self, creator: &Pubkey, machine: &Pubkey) -> Vec<Instruction> {
        let state = Self::state_pda(machine);
        vec![
            ix(
                ixs::GoLive {},
                acc::GoLive { creator: *creator, machine: *machine, machine_state: state, system_program: SYSTEM },
            ),
            ix(
                ixs::DelegateMachineState {},
                acc::DelegateMachineState {
                    payer: *creator,
                    machine: *machine,
                    buffer_machine_state: pda(&[b"buffer", state.as_ref()], &lootcade::ID),
                    delegation_record_machine_state: pda(&[b"delegation", state.as_ref()], &lootcade::DLP_ID),
                    delegation_metadata_machine_state: pda(&[b"delegation-metadata", state.as_ref()], &lootcade::DLP_ID),
                    machine_state: state,
                    owner_program: lootcade::ID,
                    delegation_program: lootcade::DLP_ID,
                    system_program: SYSTEM,
                },
            ),
        ]
    }

    /// Create + add prizes + fund + go live + delegate. Prizes: (kind, mint, amount, qty, odds).
    fn live_machine(
        &mut self,
        creator: &Keypair,
        id: u64,
        kind: u8,
        odds_mode: u8,
        grip_bps: u16,
        payment_mint: Pubkey,
        price: u64,
        ends_at: i64,
        prizes: &[(u8, Pubkey, u64, u16, u16)],
    ) -> Pubkey {
        let c = pk(creator);
        let (machine, create) = self.create_machine_ix(
            &c,
            CreateMachineArgs {
                id,
                kind,
                odds_mode,
                grip_bps,
                payment_mint,
                price,
                ends_at,
                name: format!("machine {id}"),
                uri: String::new(),
                style: [0; 64],
            },
        );
        let vault = Self::vault_pda(&machine);
        let mut v = vec![create];
        if payment_mint != Pubkey::default() {
            v.push(Self::create_ata_ix(&c, &vault, &payment_mint));
        }
        self.send(L1, &[creator], v).unwrap();
        for chunk in prizes.chunks(8) {
            let v = chunk
                .iter()
                .map(|&(kind, mint, amount, qty, odds_bps)| {
                    Self::add_prize_ix(&c, &machine, PrizeArgs { kind, mint, amount, qty, rarity: 0, odds_bps, value: amount })
                })
                .collect();
            self.send(L1, &[creator], v).unwrap();
        }
        for (i, &(kind, mint, _, qty, _)) in prizes.iter().enumerate() {
            let mut v = vec![];
            let m = if kind == 1 {
                v.push(Self::create_ata_ix(&c, &vault, &mint));
                Some(mint)
            } else {
                None
            };
            v.push(self.fund_ix(false, &c, &machine, i as u8, qty, m));
            self.send(L1, &[creator], v).unwrap();
        }
        let v = self.go_live_ixs(&c, &machine);
        self.send(L1, &[creator], v).unwrap();
        machine
    }

    fn buy_ixs(&self, player: &Pubkey, machine: &Pubkey, nonce: u64, credits: u8, burner: &Pubkey, payment_mint: Option<Pubkey>) -> (Pubkey, Vec<Instruction>) {
        let session = Self::session_pda(machine, player, nonce);
        let vault = Self::vault_pda(machine);
        let buy = ix(
            ixs::Buy { nonce, credits, pull_authority: *burner },
            acc::Buy {
                player: *player,
                machine: *machine,
                vault,
                session,
                payment_mint,
                player_token_account: payment_mint.map(|m| ata(player, &m)),
                vault_token_account: payment_mint.map(|m| ata(&vault, &m)),
                token_program: payment_mint.map(|_| TOKEN),
                system_program: SYSTEM,
                machine_state: Self::state_pda(machine),
            },
        );
        let del = ix(
            ixs::DelegateSession { nonce },
            acc::DelegateSession {
                payer: *player,
                machine: *machine,
                buffer_session: pda(&[b"buffer", session.as_ref()], &lootcade::ID),
                delegation_record_session: pda(&[b"delegation", session.as_ref()], &lootcade::DLP_ID),
                delegation_metadata_session: pda(&[b"delegation-metadata", session.as_ref()], &lootcade::DLP_ID),
                session,
                owner_program: lootcade::ID,
                delegation_program: lootcade::DLP_ID,
                system_program: SYSTEM,
            },
        );
        (session, vec![buy, del])
    }

    fn pull_ix(signer: &Pubkey, machine: &Pubkey, session: &Pubkey, count: u8, seed: u8) -> Instruction {
        ix(
            ixs::Pull { count, client_seed: [seed; 32] },
            acc::Pull {
                signer: *signer,
                machine: *machine,
                machine_state: Self::state_pda(machine),
                session: *session,
                oracle_queue: EPH_QUEUE,
                program_identity: lootcade::PROGRAM_IDENTITY,
                slot_hashes: lootcade::SLOT_HASHES_ID,
                vrf_program: VRF,
                system_program: SYSTEM,
            },
        )
    }

    /// Pull in the ER and let the simulated oracle fulfil. Returns the callback CU.
    fn pull_and_resolve(&mut self, burner: &Keypair, machine: &Pubkey, session: &Pubkey, count: u8, rnd: [u8; 32]) -> u64 {
        let i = Self::pull_ix(&pk(burner), machine, session, count, rnd[0]);
        self.send(ER, &[burner], vec![i]).unwrap();
        self.svm.set_vrf_randomness(Some(rnd));
        let slot = self.svm.get_sysvar::<Clock>().slot;
        let res = self.svm.warp_to_slot(slot + 1);
        assert_eq!(res.len(), 1, "expected exactly one VRF fulfilment");
        match &res[0] {
            Ok(m) => {
                let s: Session = self.get(ER, *session);
                assert_eq!(s.pending, 0, "callback did not resolve: {:#?}", m.logs);
                m.compute_units_consumed
            }
            Err(f) => panic!("callback failed {:?} {:#?}", f.err, f.meta.logs),
        }
    }

    /// MagicSVM artifact: its simulated undelegation leaves the DLP delegation-metadata PDA on
    /// base, and any later base tx writing the account would re-delegate it. The real DLP
    /// closes those PDAs on undelegation, so mirror that here.
    fn clear_delegation_pdas(&mut self, key: &Pubkey) {
        if self.owner(L1, *key) == Some(lootcade::DLP_ID) {
            return; // still delegated (the call failed): leave as is
        }
        for seed in [&b"delegation-metadata"[..], &b"delegation"[..]] {
            let p = pda(&[seed, key.as_ref()], &lootcade::DLP_ID);
            self.svm.set_account(a(p), solana_account::Account::default()).unwrap();
        }
    }

    fn finish(&mut self, signer: &Keypair, session: &Pubkey) -> Result<Ok_, String> {
        let r = self.finish_raw(signer, session);
        self.clear_delegation_pdas(session);
        r
    }

    fn finish_raw(&mut self, signer: &Keypair, session: &Pubkey) -> Result<Ok_, String> {
        let i = ix(
            ixs::Finish {},
            acc::Finish { signer: pk(signer), session: *session, magic_program: MAGIC_PROGRAM, magic_context: MAGIC_CONTEXT },
        );
        self.send(ER, &[signer], vec![i])
    }

    fn end_machine(&mut self, signer: &Keypair, machine: &Pubkey) -> Result<Ok_, String> {
        let r = self.end_machine_raw(signer, machine);
        self.clear_delegation_pdas(&Self::state_pda(machine));
        r
    }

    fn end_machine_raw(&mut self, signer: &Keypair, machine: &Pubkey) -> Result<Ok_, String> {
        let i = ix(
            ixs::EndMachine {},
            acc::EndMachine {
                signer: pk(signer),
                machine: *machine,
                machine_state: Self::state_pda(machine),
                magic_program: MAGIC_PROGRAM,
                magic_context: MAGIC_CONTEXT,
            },
        );
        self.send(ER, &[signer], vec![i])
    }

    fn claim_ix(signer: &Pubkey, player: &Pubkey, machine: &Pubkey, session: &Pubkey, idx: u8, mint: Option<Pubkey>) -> Instruction {
        let vault = Self::vault_pda(machine);
        ix(
            ixs::ClaimPrize { prize_index: idx },
            acc::ClaimPrize {
                signer: *signer,
                player: *player,
                machine: *machine,
                session: *session,
                vault,
                mint,
                vault_token_account: mint.map(|m| ata(&vault, &m)),
                player_token_account: mint.map(|m| ata(player, &m)),
                token_program: mint.map(|_| TOKEN),
                associated_token_program: mint.map(|_| ATA_PROGRAM),
                system_program: SYSTEM,
            },
        )
    }

    fn close_ix(signer: &Pubkey, player: &Pubkey, machine: &Pubkey, session: &Pubkey, payment_mint: Option<Pubkey>) -> Instruction {
        let vault = Self::vault_pda(machine);
        ix(
            ixs::CloseSession {},
            acc::CloseSession {
                signer: *signer,
                player: *player,
                machine: *machine,
                session: *session,
                vault,
                payment_mint,
                vault_token_account: payment_mint.map(|m| ata(&vault, &m)),
                player_token_account: payment_mint.map(|m| ata(player, &m)),
                token_program: payment_mint.map(|_| TOKEN),
                associated_token_program: payment_mint.map(|_| ATA_PROGRAM),
                system_program: SYSTEM,
            },
        )
    }

    fn withdraw_revenue_ix(&self, creator: &Pubkey, machine: &Pubkey, payment_mint: Option<Pubkey>) -> Instruction {
        let vault = Self::vault_pda(machine);
        let treasury = pk(&self.admin);
        ix(
            ixs::WithdrawRevenue {},
            acc::WithdrawRevenue {
                creator: *creator,
                config: self.config(),
                machine: *machine,
                vault,
                treasury,
                payment_mint,
                vault_token_account: payment_mint.map(|m| ata(&vault, &m)),
                creator_token_account: payment_mint.map(|m| ata(creator, &m)),
                treasury_token_account: payment_mint.map(|m| ata(&treasury, &m)),
                token_program: payment_mint.map(|_| TOKEN),
                associated_token_program: payment_mint.map(|_| ATA_PROGRAM),
                system_program: SYSTEM,
            },
        )
    }

    fn withdraw_leftover_ix(creator: &Pubkey, machine: &Pubkey, idx: u8, mint: Option<Pubkey>) -> Instruction {
        let vault = Self::vault_pda(machine);
        ix(
            ixs::WithdrawLeftover { prize_index: idx },
            acc::WithdrawLeftover {
                creator: *creator,
                machine: *machine,
                machine_state: Self::state_pda(machine),
                vault,
                mint,
                vault_token_account: mint.map(|m| ata(&vault, &m)),
                creator_token_account: mint.map(|m| ata(creator, &m)),
                token_program: mint.map(|_| TOKEN),
                associated_token_program: mint.map(|_| ATA_PROGRAM),
                system_program: SYSTEM,
            },
        )
    }

    /// Classic SPL mint owned by `payer` (mint authority), optional freeze authority.
    fn new_mint(&mut self, payer: &Keypair, decimals: u8, freeze: Option<Pubkey>) -> Pubkey {
        let mint = Keypair::new();
        let m = pk(&mint);
        let p = pk(payer);
        let rent = self.svm.minimum_balance_for_rent_exemption(82);
        let mut create = vec![0u8, 0, 0, 0];
        create.extend_from_slice(&rent.to_le_bytes());
        create.extend_from_slice(&82u64.to_le_bytes());
        create.extend_from_slice(TOKEN.as_ref());
        let mut init = vec![20u8, decimals];
        init.extend_from_slice(p.as_ref());
        match freeze {
            Some(f) => {
                init.push(1);
                init.extend_from_slice(f.as_ref());
            }
            None => init.push(0),
        }
        let ixs = vec![
            Instruction {
                program_id: a(SYSTEM),
                data: create,
                accounts: vec![AccountMeta::new(a(p), true), AccountMeta::new(a(m), true)],
            },
            Instruction { program_id: a(TOKEN), data: init, accounts: vec![AccountMeta::new(a(m), false)] },
        ];
        self.send(L1, &[payer, &mint], ixs).unwrap();
        m
    }

    /// Create ATA(owner, mint) and mint `amount` into it (payer = mint authority).
    fn mint_to(&mut self, authority: &Keypair, mint: &Pubkey, owner: &Pubkey, amount: u64) {
        let au = pk(authority);
        let mut data = vec![7u8];
        data.extend_from_slice(&amount.to_le_bytes());
        let ixs = vec![
            Self::create_ata_ix(&au, owner, mint),
            Instruction {
                program_id: a(TOKEN),
                data,
                accounts: vec![
                    AccountMeta::new(a(*mint), false),
                    AccountMeta::new(a(ata(owner, mint)), false),
                    AccountMeta::new_readonly(a(au), true),
                ],
            },
        ];
        self.send(L1, &[authority], ixs).unwrap();
    }

    /// SetAuthority(AccountOwner) on a token account owned by `owner`.
    fn reassign_token_account(&mut self, owner: &Keypair, account: &Pubkey, new_owner: &Pubkey) {
        let mut data = vec![6u8, 2, 1];
        data.extend_from_slice(new_owner.as_ref());
        let i = Instruction {
            program_id: a(TOKEN),
            data,
            accounts: vec![AccountMeta::new(a(*account), false), AccountMeta::new_readonly(a(pk(owner)), true)],
        };
        self.send(L1, &[owner], vec![i]).unwrap();
    }

    fn rent_min0(&self) -> u64 {
        self.svm.minimum_balance_for_rent_exemption(0)
    }
}

fn expect_err(r: Result<Ok_, String>, needle: &str) {
    match r {
        Ok(o) => panic!("expected failure containing {needle:?}, got Ok: {:#?}", o.logs),
        Err(e) => assert!(e.contains(needle), "expected {needle:?} in error:\n{e}"),
    }
}

// ───────────────────────────── tests ─────────────────────────────

#[test]
fn config_and_admin_auth() {
    let mut h = H::new();
    let c: Config = h.get(L1, h.config());
    assert_eq!(c.fee_bps, 500);
    assert_eq!(c.admin, lootcade::INITIAL_ADMIN);

    // Non-admin cannot update.
    let eve = h.user(SOL);
    let e = pk(&eve);
    let i = ix(
        ixs::UpdateConfig { fee_bps: Some(0), treasury: None, default_validator: None, new_admin: None },
        acc::UpdateConfig { admin: e, config: h.config() },
    );
    expect_err(h.send(L1, &[&eve], vec![i]), "Unauthorized");

    // Admin: fee cap enforced, then a valid update.
    let ad = pk(&h.admin);
    let admin = h.admin.insecure_clone();
    let i = ix(
        ixs::UpdateConfig { fee_bps: Some(2001), treasury: None, default_validator: None, new_admin: None },
        acc::UpdateConfig { admin: ad, config: h.config() },
    );
    expect_err(h.send(L1, &[&admin], vec![i]), "FeeTooHigh");
    let i = ix(
        ixs::UpdateConfig { fee_bps: Some(700), treasury: None, default_validator: None, new_admin: None },
        acc::UpdateConfig { admin: ad, config: h.config() },
    );
    h.send(L1, &[&admin], vec![i]).unwrap();
    let c: Config = h.get(L1, h.config());
    assert_eq!(c.fee_bps, 700);
}

#[test]
fn faucet_mints_and_caps() {
    let mut h = H::new();
    let u = h.user(SOL);
    h.faucet(&u, 1_000_000_000).unwrap();
    h.faucet(&u, 5).unwrap();
    assert_eq!(h.token_balance(ata(&pk(&u), &h.tusdc)), 1_000_000_005);
    expect_err(h.faucet(&u, 1_000_000_001), "InvalidArgs");
}

#[test]
fn draft_lifecycle_add_remove_fund_unfund_close() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    h.faucet(&creator, 1_000_000_000).unwrap();
    let t = h.tusdc;

    // Validation of create args.
    let bad = CreateMachineArgs {
        id: 1, kind: 2, odds_mode: 0, grip_bps: 0, payment_mint: Pubkey::default(), price: 1,
        ends_at: 0, name: "x".into(), uri: String::new(), style: [0; 64],
    };
    let (_, i) = h.create_machine_ix(&c, bad);
    expect_err(h.send(L1, &[&creator], vec![i]), "InvalidArgs");

    let (machine, i) = h.create_machine_ix(
        &c,
        CreateMachineArgs {
            id: 1, kind: 0, odds_mode: 1, grip_bps: 1234, payment_mint: Pubkey::default(), price: 1000,
            ends_at: 0, name: "Draft".into(), uri: String::new(), style: [7; 64],
        },
    );
    let vault = H::vault_pda(&machine);
    h.send(L1, &[&creator], vec![i]).unwrap();
    assert_eq!(h.lamports(vault), h.rent_min0());
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.grip_bps, 10_000, "grip forced for GACHA");
    assert_eq!(m.fee_bps, 500);

    // Unauthorized add_prize.
    let eve = h.user(SOL);
    let i = H::add_prize_ix(&pk(&eve), &machine, PrizeArgs { kind: 0, mint: Pubkey::default(), amount: 1, qty: 1, rarity: 0, odds_bps: 1, value: 0 });
    expect_err(h.send(L1, &[&eve], vec![i]), "Unauthorized");

    // SOL prize with a mint is rejected; FIXED odds overflow rejected.
    let i = H::add_prize_ix(&c, &machine, PrizeArgs { kind: 0, mint: t, amount: 1, qty: 1, rarity: 0, odds_bps: 1, value: 0 });
    expect_err(h.send(L1, &[&creator], vec![i]), "InvalidMint");
    let p0 = PrizeArgs { kind: 0, mint: Pubkey::default(), amount: SOL / 10, qty: 3, rarity: 1, odds_bps: 6000, value: 5 };
    let p1 = PrizeArgs { kind: 1, mint: t, amount: 1_000_000, qty: 4, rarity: 2, odds_bps: 4000, value: 5 };
    h.send(L1, &[&creator], vec![H::add_prize_ix(&c, &machine, p0), H::add_prize_ix(&c, &machine, p1)]).unwrap();
    let over = PrizeArgs { kind: 0, mint: Pubkey::default(), amount: 1, qty: 1, rarity: 0, odds_bps: 1, value: 0 };
    expect_err(h.send(L1, &[&creator], vec![H::add_prize_ix(&c, &machine, over.clone())]), "OddsOverflow");

    // go_live before funding fails.
    let v = h.go_live_ixs(&c, &machine);
    expect_err(h.send(L1, &[&creator], v), "PrizeNotFunded");

    // Fund SOL prize partially, overfund fails, fund token prize fully.
    let before = h.lamports(vault);
    h.send(L1, &[&creator], vec![h.fund_ix(false, &c, &machine, 0, 2, None)]).unwrap();
    assert_eq!(h.lamports(vault) - before, 2 * SOL / 10);
    expect_err(h.send(L1, &[&creator], vec![h.fund_ix(false, &c, &machine, 0, 2, None)]), "FundingExceeded");
    h.send(L1, &[&creator], vec![H::create_ata_ix(&c, &vault, &t), h.fund_ix(false, &c, &machine, 1, 4, Some(t))]).unwrap();
    assert_eq!(h.token_balance(ata(&vault, &t)), 4_000_000);
    // Wrong mint for token prize.
    expect_err(h.send(L1, &[&creator], vec![h.fund_ix(false, &c, &machine, 1, 0, Some(t))]), "InvalidArgs");

    // remove_prize of a funded prize fails.
    let i = ix(ixs::RemovePrize { index: 0 }, acc::EditPrizes { creator: c, machine });
    expect_err(h.send(L1, &[&creator], vec![i]), "InvalidArgs");

    // close_draft with funded prizes fails.
    let close = ix(ixs::CloseDraft {}, acc::CloseDraft { creator: c, machine, vault, system_program: SYSTEM });
    expect_err(h.send(L1, &[&creator], vec![close.clone()]), "InvalidArgs");

    // Unfund everything, then remove a prize and close the draft.
    h.send(L1, &[&creator], vec![h.fund_ix(true, &c, &machine, 0, 2, None), h.fund_ix(true, &c, &machine, 1, 4, Some(t))]).unwrap();
    assert_eq!(h.lamports(vault), h.rent_min0());
    assert_eq!(h.token_balance(ata(&c, &t)), 1_000_000_000);
    expect_err(h.send(L1, &[&creator], vec![h.fund_ix(true, &c, &machine, 0, 1, None)]), "FundingExceeded");
    let i = ix(ixs::RemovePrize { index: 0 }, acc::EditPrizes { creator: c, machine });
    h.send(L1, &[&creator], vec![i]).unwrap();
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.prizes.len(), 1);
    assert_eq!(m.prizes[0].mint, t, "swap_remove moved the last prize to index 0");
    h.send(L1, &[&creator], vec![close]).unwrap();
    assert!(h.data(L1, machine).is_none(), "machine closed");
    assert_eq!(h.lamports(vault), 0, "vault swept");
}

/// Full SOL flow: BOX gacha, delegated state + session, ER pulls with simulated VRF,
/// finish (commit+undelegate), claims, double-claim, close (refund), revenue fee split,
/// leftover lock, end_machine, leftovers.
#[test]
fn sol_gacha_full_flow() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    let machine = h.live_machine(
        &creator, 7, 0, 0, 0, Pubkey::default(), SOL / 100, 0,
        &[(0, Pubkey::default(), SOL / 10, 3, 0), (0, Pubkey::default(), SOL / 5, 2, 0)],
    );
    let state = H::state_pda(&machine);
    let vault = H::vault_pda(&machine);
    assert_eq!(h.owner(L1, state), Some(lootcade::DLP_ID), "state delegated");
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.status, 1);

    // Leftover is locked while live (state delegated → typed account fails) .
    expect_err(h.send(L1, &[&creator], vec![H::withdraw_leftover_ix(&c, &machine, 0, None)]), "AccountOwnedByWrongProgram");

    // Buy 4 credits.
    let player = h.user(5 * SOL);
    let p = pk(&player);
    let burner = h.user(SOL / 100);
    let b = pk(&burner);
    let (session, v) = h.buy_ixs(&p, &machine, 42, 4, &b, None);
    let vault_before = h.lamports(vault);
    h.send(L1, &[&player], v).unwrap();
    assert_eq!(h.lamports(vault) - vault_before, 4 * SOL / 100);
    assert_eq!(h.owner(L1, session), Some(lootcade::DLP_ID), "session delegated");

    // Re-delegation / L1 writes to a delegated session are impossible: claim fails.
    expect_err(h.send(L1, &[&player], vec![H::claim_ix(&p, &p, &machine, &session, 0, None)]), "AccountOwnedByWrongProgram");

    // Unauthorized pull signer.
    let eve = h.user(SOL);
    expect_err(h.send(ER, &[&eve], vec![H::pull_ix(&pk(&eve), &machine, &session, 1, 1)]), "Unauthorized");
    // Too many pulls for credits.
    expect_err(h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 5, 1)]), "NotEnoughCredits");

    // Pull 3 via burner, VRF resolves.
    let cu = h.pull_and_resolve(&burner, &machine, &session, 3, [11; 32]);
    println!("resolve(3 pulls, 2 prizes) CU = {cu}");
    let s: Session = h.get(ER, session);
    assert_eq!(s.used, 3);
    assert_eq!(s.request_id, (1 << 16) + 1, "first session of the machine: base 1 << 16, one request");
    assert!(s.results[..3].iter().all(|&r| r < 2), "gacha BOX always wins");
    let st: MachineState = h.get(ER, state);
    assert_eq!(st.total_pulls, 3);
    assert_eq!(st.remaining[0] + st.remaining[1], 2);
    assert_eq!(st.recent[0].player, p);

    // Spoofed resolve (wrong identity) is rejected.
    let spoof = ix(
        ixs::Resolve { randomness: [1; 32], request_id: 2 },
        acc::Resolve { vrf_program_identity: pk(&eve), machine, machine_state: state, session },
    );
    expect_err(h.send(ER, &[&eve], vec![spoof]), "ConstraintAddress");

    // Duplicate / stale delivery signed by the scoped identity (sig-verify off) is a no-op Ok.
    {
        h.svm.ephemeral_mut().set_sigverify(false);
        let dup = ix(
            ixs::Resolve { randomness: [99; 32], request_id: s.request_id },
            acc::Resolve { vrf_program_identity: lootcade::VRF_SCOPED_IDENTITY, machine, machine_state: state, session },
        );
        let bh = h.svm.latest_blockhash_for(ER);
        let mut tx = Transaction::new_unsigned(Message::new(&[dup], Some(&burner.pubkey())));
        tx.partial_sign(&[&burner], bh);
        let r = h.svm.send_transaction_to(ER, tx);
        h.svm.expire_blockhash_for(ER);
        h.svm.ephemeral_mut().set_sigverify(true);
        let m = r.expect("stale delivery must not error");
        assert!(m.logs.iter().any(|l| l.contains("stale")), "{:#?}", m.logs);
        let s2: Session = h.get(ER, session);
        assert_eq!(s2.used, 3);
        assert_eq!(s2.results, s.results);
    }

    // Finish with 1 unused credit: commit + undelegate back to L1.
    h.finish(&burner, &session).unwrap();
    assert_eq!(h.owner(L1, session), Some(lootcade::ID), "session undelegated");
    let s: Session = h.get(L1, session);
    assert_eq!(s.used, 3);

    // close_session with unclaimed prizes settles (refund 1 unused credit, revenue 3 × price)
    // but keeps the session open for the claims; a second close is rejected.
    let before = h.lamports(p);
    h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, None)]).unwrap();
    assert_eq!(h.lamports(p) + 5_000 - before, SOL / 100);
    let m: Machine = h.get(L1, machine);
    assert_eq!((m.revenue_settled, m.pulls_settled, m.sessions_open), (3 * SOL / 100, 3, 0));
    expect_err(h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, None)]), "UnclaimedPrizes");
    // Third party cannot claim before expiry.
    expect_err(h.send(L1, &[&eve], vec![H::claim_ix(&pk(&eve), &p, &machine, &session, 0, None)]), "Unauthorized");

    // Claim each won index.
    let mut won = [0u64; 2];
    for &r in &s.results[..3] {
        won[r as usize] += 1;
    }
    let amounts = [SOL / 10, SOL / 5];
    for idx in 0..2u8 {
        let i = H::claim_ix(&p, &p, &machine, &session, idx, None);
        if won[idx as usize] == 0 {
            expect_err(h.send(L1, &[&player], vec![i]), "NothingToClaim");
            continue;
        }
        let before = h.lamports(p);
        let fee_payer_cost = 5_000;
        h.send(L1, &[&player], vec![i.clone()]).unwrap();
        assert_eq!(h.lamports(p) + fee_payer_cost - before, won[idx as usize] * amounts[idx as usize]);
        // Double claim rejected.
        expect_err(h.send(L1, &[&player], vec![i]), "NothingToClaim");
    }

    // Close after the claims: only the session rent comes back (already settled).
    let before = h.lamports(p);
    let session_rent = h.lamports(session);
    h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, None)]).unwrap();
    assert_eq!(h.lamports(p) + 5_000 - before, session_rent);
    assert!(h.data(L1, session).is_none());
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.revenue_settled, 3 * SOL / 100);
    assert_eq!(m.pulls_settled, 3);
    assert_eq!(m.sessions_open, 0);

    // Revenue: non-creator rejected; creator gets 95%, treasury 5%.
    let i = h.withdraw_revenue_ix(&pk(&eve), &machine, None);
    expect_err(h.send(L1, &[&eve], vec![i]), "Unauthorized");
    let t0 = h.lamports(pk(&h.admin));
    let c0 = h.lamports(c);
    let i = h.withdraw_revenue_ix(&c, &machine, None);
    h.send(L1, &[&creator], vec![i.clone()]).unwrap();
    let rev = 3 * SOL / 100;
    assert_eq!(h.lamports(pk(&h.admin)) - t0, rev * 500 / 10_000);
    assert_eq!(h.lamports(c) + 5_000 - c0, rev - rev * 500 / 10_000);
    expect_err(h.send(L1, &[&creator], vec![i]), "NothingToWithdraw");

    // Not sold out and no end date: end_machine refuses.
    expect_err(h.end_machine(&burner, &machine), "NotEnded");

    // Second session buys the remaining 2 prizes → sold out mid-batch (pull 3, only 2 resolve).
    let (s2, v) = h.buy_ixs(&p, &machine, 43, 3, &b, None);
    h.send(L1, &[&player], v).unwrap();
    h.pull_and_resolve(&burner, &machine, &s2, 3, [12; 32]);
    let s: Session = h.get(ER, s2);
    assert_eq!(s.used, 2, "third pull not consumed: sold out");
    let st: MachineState = h.get(ER, state);
    assert!(st.sold_out);
    expect_err(h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &s2, 1, 3)]), "SoldOut");

    // Anyone can end a sold-out machine.
    h.end_machine(&eve, &machine).unwrap();
    assert_eq!(h.owner(L1, state), Some(lootcade::ID));
    let st: MachineState = h.get(L1, state);
    assert!(st.sold_out);
    assert_eq!(st.total_pulls, 5);

    // Audit fix: once end_machine brought the sold-out state back to L1, buy refuses.
    let (_, v) = h.buy_ixs(&p, &machine, 99, 1, &b, None);
    expect_err(h.send(L1, &[&player], v), "SoldOut");

    // Audit fix: leftovers wait until every session is settled (s2 still open).
    expect_err(h.send(L1, &[&creator], vec![H::withdraw_leftover_ix(&c, &machine, 0, None)]), "SessionsOpen");

    // Settle second session: claims + refund of 1 credit.
    h.finish(&burner, &s2).unwrap();
    let s: Session = h.get(L1, s2);
    let mut v = vec![];
    let mut seen = [false; 2];
    for &r in &s.results[..2] {
        if !seen[r as usize] {
            seen[r as usize] = true;
            v.push(H::claim_ix(&p, &p, &machine, &s2, r, None));
        }
    }
    v.push(H::close_ix(&p, &p, &machine, &s2, None));
    h.send(L1, &[&player], v).unwrap();
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.revenue_settled, 5 * SOL / 100);
    assert_eq!(m.won_qty[..2], [3, 2], "every win recorded on L1");
    // Leftovers: all 0 (sold out), still allowed and sets ENDED.
    h.send(L1, &[&creator], vec![H::withdraw_leftover_ix(&c, &machine, 0, None)]).unwrap();
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.status, 2);
    // The vault keeps exactly rent-min + unwithdrawn revenue.
    assert_eq!(h.lamports(vault), h.rent_min0() + 2 * SOL / 100);
    h.send(L1, &[&creator], vec![h.withdraw_revenue_ix(&c, &machine, None)]).unwrap();
    assert_eq!(h.lamports(vault), h.rent_min0(), "vault never below rent-min");
    // Status ENDED: no more buys.
    let (_, v) = h.buy_ixs(&p, &machine, 44, 1, &b, None);
    expect_err(h.send(L1, &[&player], v), "NotLive");
}

/// SPL payment (tUSDC) + token prize, CLAW BOX with grip, FIXED machine, leftover lock by end
/// date, expiry-based permissionless finish/claim/close.
#[test]
fn spl_payment_token_prize_and_leftover_lock() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    h.faucet(&creator, 1_000_000_000).unwrap();
    let t = h.tusdc;
    let end = h.now() + 3_600;
    // CLAW BOX, grip 50%, price 2 tUSDC, token prize (1 tUSDC × 20) + SOL prize.
    let machine = h.live_machine(
        &creator, 1, 1, 0, 5_000, t, 2_000_000, end,
        &[(1, t, 1_000_000, 20, 0), (0, Pubkey::default(), SOL / 100, 5, 0)],
    );
    let vault = H::vault_pda(&machine);
    let state = H::state_pda(&machine);
    assert_eq!(h.token_balance(ata(&vault, &t)), 20_000_000);

    let player = h.user(SOL);
    let p = pk(&player);
    h.faucet(&player, 100_000_000).unwrap();
    let burner = h.user(SOL / 100);
    let b = pk(&burner);
    let (session, v) = h.buy_ixs(&p, &machine, 1, 6, &b, Some(t));
    h.send(L1, &[&player], v).unwrap();
    assert_eq!(h.token_balance(ata(&vault, &t)), 32_000_000);
    assert_eq!(h.token_balance(ata(&p, &t)), 88_000_000);

    // CLAW: only 1 pull per request.
    expect_err(h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 2, 1)]), "TooManyPulls");
    for k in 0..4u8 {
        h.pull_and_resolve(&burner, &machine, &session, 1, [30 + k; 32]);
    }
    // A pull left pending at finish is refunded.
    h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 1, 9)]).unwrap();
    expect_err(h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 1, 10)]), "PullPending");
    let s: Session = h.get(ER, session);
    assert_eq!((s.used, s.pending), (4, 1));
    let results: Vec<u8> = s.results[..4].to_vec();
    println!("claw results {results:?}");

    // Leftovers locked before end: end_machine refuses.
    expect_err(h.end_machine(&burner, &machine), "NotEnded");

    // Player disappears; after expiry anyone finishes/claims/closes, prizes still go to the player.
    let eve = h.user(SOL);
    let e = pk(&eve);
    expect_err(h.finish(&eve, &session), "Unauthorized");
    h.set_time(s.expires_at + 1);
    h.finish(&eve, &session).unwrap();
    // Late VRF delivery for the pending pull hits an undelegated session: nothing changes.
    let slot = h.svm.get_sysvar::<Clock>().slot;
    let _ = h.svm.warp_to_slot(slot + 1);
    let s: Session = h.get(L1, session);
    assert_eq!((s.used, s.pending), (4, 1));

    let mut v = vec![];
    for idx in 0..2u8 {
        if results.contains(&idx) {
            v.push(H::claim_ix(&e, &p, &machine, &session, idx, if idx == 0 { Some(t) } else { None }));
        }
    }
    let p_sol = h.lamports(p);
    let p_tok = h.token_balance(ata(&p, &t));
    v.push(H::close_ix(&e, &p, &machine, &session, Some(t)));
    h.send(L1, &[&eve], v).unwrap();
    let wins0 = results.iter().filter(|&&r| r == 0).count() as u64;
    let wins1 = results.iter().filter(|&&r| r == 1).count() as u64;
    // Refund: 6 - 4 = 2 credits × 2 tUSDC.
    assert_eq!(h.token_balance(ata(&p, &t)) - p_tok, wins0 * 1_000_000 + 2 * 2_000_000);
    assert!(h.lamports(p) - p_sol >= wins1 * SOL / 100);
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.revenue_settled, 4 * 2_000_000);

    // Revenue in tUSDC: treasury ATA created on the fly.
    let tr = pk(&h.admin);
    h.send(L1, &[&creator], vec![h.withdraw_revenue_ix(&c, &machine, Some(t))]).unwrap();
    assert_eq!(h.token_balance(ata(&tr, &t)), 8_000_000 * 500 / 10_000);
    assert_eq!(h.token_balance(ata(&c, &t)), 1_000_000_000 - 20_000_000 + 8_000_000 * 9_500 / 10_000);

    // Past end date: no buys; end_machine works; leftovers withdrawable.
    let (_, v) = h.buy_ixs(&p, &machine, 2, 1, &b, Some(t));
    expect_err(h.send(L1, &[&player], v), "MachineEnded");
    h.end_machine(&eve, &machine).unwrap();
    let st: MachineState = h.get(L1, state);
    // Non-creator cannot withdraw leftovers.
    expect_err(h.send(L1, &[&eve], vec![H::withdraw_leftover_ix(&e, &machine, 0, Some(t))]), "Unauthorized");
    let c_tok = h.token_balance(ata(&c, &t));
    h.send(L1, &[&creator], vec![
        H::withdraw_leftover_ix(&c, &machine, 0, Some(t)),
        H::withdraw_leftover_ix(&c, &machine, 1, None),
    ]).unwrap();
    assert_eq!(h.token_balance(ata(&c, &t)) - c_tok, st.remaining[0] as u64 * 1_000_000);
    assert_eq!(h.token_balance(ata(&vault, &t)), 0, "vault token balance fully accounted");
    assert_eq!(h.lamports(vault), h.rent_min0(), "vault SOL fully accounted");
    let st: MachineState = h.get(L1, state);
    assert_eq!(st.remaining[0], 0);
}

/// FIXED odds machine and the CU budget of resolve: 32 prizes, 10 pulls in one callback.
#[test]
fn fixed_odds_and_resolve_cu_budget() {
    let mut h = H::new();
    let creator = h.user(50 * SOL);
    let prizes: Vec<(u8, Pubkey, u64, u16, u16)> =
        (0..32).map(|i| (0u8, Pubkey::default(), 1_000_000u64, 3u16, if i == 0 { 1 } else { 300u16 })).collect();
    let machine = h.live_machine(&creator, 9, 0, 1, 0, Pubkey::default(), 1_000, 0, &prizes);
    let player = h.user(SOL);
    let p = pk(&player);
    let burner = h.user(SOL / 100);
    let b = pk(&burner);
    let (session, v) = h.buy_ixs(&p, &machine, 5, 30, &b, None);
    h.send(L1, &[&player], v).unwrap();
    let mut max_cu = 0;
    for k in 0..3u8 {
        let cu = h.pull_and_resolve(&burner, &machine, &session, 10, [50 + k; 32]);
        println!("resolve(10 pulls, 32 prizes, FIXED) CU = {cu}");
        max_cu = max_cu.max(cu);
    }
    assert!(max_cu < 100_000, "resolve too expensive: {max_cu}");
    let s: Session = h.get(ER, session);
    assert_eq!(s.used, 30);
    // 1 + 31 × 300 = 9301 bps → some losses expected.
    // Independent re-computation of the outcomes with the pure function.
    let mut rem = [3u16; 32];
    let odds: Vec<u16> = prizes.iter().map(|x| x.4).collect();
    let mut expected = vec![];
    for k in 0..3u8 {
        let o = lootcade::outcome::resolve_outcomes(&[50 + k; 32], 10, 0, 1, 10_000, &odds, &mut rem);
        expected.extend_from_slice(&o.codes[..o.count as usize]);
    }
    assert_eq!(s.results.to_vec(), expected);
    assert!(expected.contains(&LOSE));
    expect_err(h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 1, 1)]), "NotEnoughCredits");
}

// ───────────────────────────── audit regressions ─────────────────────────────

/// Audit: withdraw_leftover trusted MachineState.remaining only. Now it needs every session
/// settled (sessions_open == 0) and is capped by L1-recorded wins, so a MachineState that comes
/// back to L1 stale (rollback to the go_live snapshot) cannot re-pay prizes already won.
#[test]
fn leftover_needs_settled_sessions_and_is_capped_by_l1_wins() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    let end = h.now() + 3_600;
    let machine = h.live_machine(&creator, 3, 0, 0, 0, Pubkey::default(), SOL / 100, end, &[(0, Pubkey::default(), SOL / 10, 3, 0)]);
    let state = H::state_pda(&machine);
    let vault = H::vault_pda(&machine);
    let player = h.user(5 * SOL);
    let p = pk(&player);
    let burner = h.user(SOL / 100);
    let (session, v) = h.buy_ixs(&p, &machine, 1, 2, &pk(&burner), None);
    h.send(L1, &[&player], v).unwrap();
    h.pull_and_resolve(&burner, &machine, &session, 2, [5; 32]);
    h.finish(&burner, &session).unwrap();
    h.send(L1, &[&player], vec![H::claim_ix(&p, &p, &machine, &session, 0, None)]).unwrap();

    h.set_time(end + 1);
    h.end_machine(&burner, &machine).unwrap();
    // Session not settled yet: leftovers wait.
    expect_err(h.send(L1, &[&creator], vec![H::withdraw_leftover_ix(&c, &machine, 0, None)]), "SessionsOpen");
    h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, None)]).unwrap();
    let m: Machine = h.get(L1, machine);
    assert_eq!((m.sessions_open, m.won_qty[0]), (0, 2));

    // Simulate the DLP rollback: MachineState back on L1 with the go_live snapshot (remaining = 3).
    let mut acct = h.svm.get_account_for(L1, &a(state)).unwrap();
    acct.data[40..42].copy_from_slice(&3u16.to_le_bytes());
    h.svm.set_account(a(state), acct).unwrap();
    let st: MachineState = h.get(L1, state);
    assert_eq!(st.remaining[0], 3);

    let c0 = h.lamports(c);
    h.send(L1, &[&creator], vec![H::withdraw_leftover_ix(&c, &machine, 0, None)]).unwrap();
    assert_eq!(h.lamports(c) + 5_000 - c0, SOL / 10, "only the 1 unit nobody won");
    // Vault keeps exactly rent-min + the unwithdrawn revenue (2 pulls).
    assert_eq!(h.lamports(vault), h.rent_min0() + 2 * SOL / 100);
}

/// Audit: a prize that cannot be paid (here: the player reassigned his prize ATA) used to lock
/// the session forever (close_session required every win claimed): refund, revenue and
/// leftovers stuck. Now close_session settles anyway, the win stays reserved and claimable, and
/// a later close (after the claim) closes the account. Also: mints with a freeze authority are
/// rejected (prizes: unless it is the Metaplex edition PDA; payment mint: always), and the
/// payment mint must be a real classic SPL mint at create_machine.
#[test]
fn settle_with_unclaimed_wins_and_freeze_authority_mints() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    h.faucet(&creator, 100_000_000).unwrap();
    let t = h.tusdc;

    // Payment mint validation.
    let args = |id: u64, mint: Pubkey| CreateMachineArgs {
        id, kind: 0, odds_mode: 0, grip_bps: 0, payment_mint: mint, price: 1_000_000,
        ends_at: 0, name: "m".into(), uri: String::new(), style: [0; 64],
    };
    let freezable = h.new_mint(&creator, 6, Some(c));
    let (_, i) = h.create_machine_ix(&c, args(50, freezable));
    expect_err(h.send(L1, &[&creator], vec![i]), "FreezeAuthority");
    let (_, mut i) = h.create_machine_ix(&c, args(51, t));
    i.accounts.pop(); // no payment_mint account
    i.accounts.push(AccountMeta::new_readonly(a(lootcade::ID), false));
    expect_err(h.send(L1, &[&creator], vec![i]), "MissingAccount");
    let not_a_mint = pk(&Keypair::new());
    let (_, mut i) = h.create_machine_ix(&c, args(52, t));
    i.accounts.last_mut().unwrap().pubkey = a(not_a_mint);
    expect_err(h.send(L1, &[&creator], vec![i]), "AccountNotInitialized");

    // Prize mint validation: creator-controlled freeze authority rejected, edition PDA accepted.
    let (draft, i) = h.create_machine_ix(&c, args(53, t));
    h.send(L1, &[&creator], vec![i]).unwrap();
    h.mint_to(&creator, &freezable, &c, 10);
    let pz = |mint| PrizeArgs { kind: 1, mint, amount: 1, qty: 1, rarity: 0, odds_bps: 0, value: 1 };
    h.send(L1, &[&creator], vec![H::add_prize_ix(&c, &draft, pz(freezable))]).unwrap();
    let dv = H::vault_pda(&draft);
    let v = vec![H::create_ata_ix(&c, &dv, &freezable), h.fund_ix(false, &c, &draft, 0, 1, Some(freezable))];
    expect_err(h.send(L1, &[&creator], v), "FreezeAuthority");
    let nft = {
        // A mint whose freeze authority is its own Metaplex edition PDA (classic NFT layout).
        let probe = Keypair::new();
        let m = pk(&probe);
        let edition = pda(&[b"metadata", TOKEN_METADATA.as_ref(), m.as_ref(), b"edition"], &TOKEN_METADATA);
        let rent = h.svm.minimum_balance_for_rent_exemption(82);
        let mut create = vec![0u8, 0, 0, 0];
        create.extend_from_slice(&rent.to_le_bytes());
        create.extend_from_slice(&82u64.to_le_bytes());
        create.extend_from_slice(TOKEN.as_ref());
        let mut init = vec![20u8, 0];
        init.extend_from_slice(c.as_ref());
        init.push(1);
        init.extend_from_slice(edition.as_ref());
        let ixs = vec![
            Instruction { program_id: a(SYSTEM), data: create, accounts: vec![AccountMeta::new(a(c), true), AccountMeta::new(a(m), true)] },
            Instruction { program_id: a(TOKEN), data: init, accounts: vec![AccountMeta::new(a(m), false)] },
        ];
        h.send(L1, &[&creator, &probe], ixs).unwrap();
        m
    };
    h.mint_to(&creator, &nft, &c, 1);
    h.send(L1, &[&creator], vec![H::add_prize_ix(&c, &draft, pz(nft))]).unwrap();
    h.send(L1, &[&creator], vec![H::create_ata_ix(&c, &dv, &nft), h.fund_ix(false, &c, &draft, 1, 1, Some(nft))]).unwrap();

    // Live machine paid in tUSDC with one plain token prize N (no freeze authority).
    let n = h.new_mint(&creator, 0, None);
    h.mint_to(&creator, &n, &c, 5);
    let end = h.now() + 3_600;
    let machine = h.live_machine(&creator, 54, 0, 0, 0, t, 1_000_000, end, &[(1, n, 1, 3, 0)]);
    let vault = H::vault_pda(&machine);
    let player = h.user(SOL);
    let p = pk(&player);
    h.faucet(&player, 10_000_000).unwrap();
    let burner = h.user(SOL / 100);
    let (session, v) = h.buy_ixs(&p, &machine, 7, 3, &pk(&burner), Some(t));
    h.send(L1, &[&player], v).unwrap();
    h.pull_and_resolve(&burner, &machine, &session, 1, [8; 32]);
    h.finish(&burner, &session).unwrap();
    // The player's prize ATA exists but belongs to someone else now: the claim cannot be paid.
    let eve = h.user(SOL);
    h.send(L1, &[&player], vec![H::create_ata_ix(&p, &p, &n)]).unwrap();
    h.reassign_token_account(&player, &ata(&p, &n), &pk(&eve));
    expect_err(h.send(L1, &[&player], vec![H::claim_ix(&p, &p, &machine, &session, 0, Some(n))]), "Unauthorized");

    // close_session settles anyway: 2 credits refunded, 1 pull of revenue, win recorded on L1.
    let p_tok = h.token_balance(ata(&p, &t));
    h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, Some(t))]).unwrap();
    assert_eq!(h.token_balance(ata(&p, &t)) - p_tok, 2_000_000);
    let m: Machine = h.get(L1, machine);
    assert_eq!((m.revenue_settled, m.sessions_open, m.pulls_settled, m.won_qty[0]), (1_000_000, 0, 1, 1));
    let s: Session = h.get(L1, session);
    assert!(s.settled(), "session kept open for the unclaimed win");
    // No double settlement; the account stays until the win is claimed.
    expect_err(h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, Some(t))]), "UnclaimedPrizes");
    h.send(L1, &[&creator], vec![h.withdraw_revenue_ix(&c, &machine, Some(t))]).unwrap();

    // Leftovers after the end: the unclaimed win stays reserved in the vault.
    h.set_time(end + 1);
    h.end_machine(&burner, &machine).unwrap();
    let c_n = h.token_balance(ata(&c, &n));
    h.send(L1, &[&creator], vec![H::withdraw_leftover_ix(&c, &machine, 0, Some(n))]).unwrap();
    assert_eq!(h.token_balance(ata(&c, &n)) - c_n, 2);
    assert_eq!(h.token_balance(ata(&vault, &n)), 1, "won unit reserved");

    // Eve hands the ATA back; the claim works on the settled session, then close closes it.
    h.reassign_token_account(&eve, &ata(&p, &n), &p);
    let rent = h.lamports(session);
    let p0 = h.lamports(p);
    h.send(L1, &[&player], vec![
        H::claim_ix(&p, &p, &machine, &session, 0, Some(n)),
        H::close_ix(&p, &p, &machine, &session, Some(t)),
    ]).unwrap();
    assert_eq!(h.token_balance(ata(&p, &n)), 1);
    assert!(h.data(L1, session).is_none(), "closed");
    assert_eq!(h.lamports(p) + 5_000 - p0, rent);
    let m: Machine = h.get(L1, machine);
    assert_eq!((m.revenue_settled, m.sessions_open), (1_000_000, 0), "no double settlement");
    assert_eq!(h.token_balance(ata(&vault, &n)), 0);
    assert_eq!(h.token_balance(ata(&vault, &t)), 1_000_000 - 1_000_000 * 500 / 10_000 - (1_000_000 - 1_000_000 * 500 / 10_000));
}

/// Audit: after expiry a third party cranking close_session must not be blocked by a player who
/// reassigned his payment-mint ATA (that would keep sessions_open > 0 and lock leftovers):
/// the refund is forfeited to revenue instead.
#[test]
fn expired_crank_settles_when_refund_ata_is_blocked() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    h.faucet(&creator, 10_000_000).unwrap();
    let t = h.tusdc;
    let machine = h.live_machine(&creator, 60, 0, 0, 0, t, 1_000_000, 0, &[(0, Pubkey::default(), SOL / 100, 5, 0)]);
    let player = h.user(SOL);
    let p = pk(&player);
    h.faucet(&player, 10_000_000).unwrap();
    let burner = h.user(SOL / 100);
    let (session, v) = h.buy_ixs(&p, &machine, 1, 3, &pk(&burner), Some(t));
    h.send(L1, &[&player], v).unwrap();
    h.pull_and_resolve(&burner, &machine, &session, 1, [3; 32]);
    let eve = h.user(SOL);
    let e = pk(&eve);
    h.reassign_token_account(&player, &ata(&p, &t), &e);
    let s: Session = h.get(ER, session);
    // The player himself gets a hard error (he can fix his ATA).
    h.finish(&burner, &session).unwrap();
    expect_err(h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, Some(t))]), "Unauthorized");
    h.set_time(s.expires_at + 1);
    let won = s.results[0];
    h.send(L1, &[&eve], vec![
        H::claim_ix(&e, &p, &machine, &session, won, None),
        H::close_ix(&e, &p, &machine, &session, Some(t)),
    ]).unwrap();
    assert!(h.data(L1, session).is_none());
    let m: Machine = h.get(L1, machine);
    assert_eq!((m.sessions_open, m.revenue_settled), (0, 3_000_000), "1 pull + 2 forfeited credits");
}

/// Audit: FIXED prizes with 0 bps can never be drawn → machine could never sell out.
#[test]
fn fixed_zero_odds_prize_rejected() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    let (machine, i) = h.create_machine_ix(
        &c,
        CreateMachineArgs {
            id: 1, kind: 0, odds_mode: 1, grip_bps: 0, payment_mint: Pubkey::default(), price: 1000,
            ends_at: 0, name: "F".into(), uri: String::new(), style: [0; 64],
        },
    );
    h.send(L1, &[&creator], vec![i]).unwrap();
    let pz = |odds_bps| PrizeArgs { kind: 0, mint: Pubkey::default(), amount: 1_000, qty: 2, rarity: 0, odds_bps, value: 0 };
    expect_err(h.send(L1, &[&creator], vec![H::add_prize_ix(&c, &machine, pz(0))]), "InvalidArgs");
    h.send(L1, &[&creator], vec![H::add_prize_ix(&c, &machine, pz(1))]).unwrap();
}

/// Audit: the treasury fee was floored per withdrawal, so withdrawing after every small
/// session close skipped it. It is now computed on cumulative revenue.
#[test]
fn fee_is_charged_on_cumulative_revenue() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let c = pk(&creator);
    // FIXED, 1 bps prize: pulls (almost) always lose; price 1 lamport.
    let machine = h.live_machine(&creator, 2, 0, 1, 0, Pubkey::default(), 1, 0, &[(0, Pubkey::default(), 1_000_000, 1, 1)]);
    let treasury = pk(&h.admin);
    let t0 = h.lamports(treasury);
    for nonce in 0..2u64 {
        let player = h.user(SOL);
        let p = pk(&player);
        let burner = h.user(SOL / 100);
        let (session, v) = h.buy_ixs(&p, &machine, nonce, 19, &pk(&burner), None);
        h.send(L1, &[&player], v).unwrap();
        h.pull_and_resolve(&burner, &machine, &session, 10, [nonce as u8 * 2 + 1; 32]);
        h.pull_and_resolve(&burner, &machine, &session, 9, [nonce as u8 * 2 + 2; 32]);
        h.finish(&burner, &session).unwrap();
        let s: Session = h.get(L1, session);
        let mut v = vec![];
        if s.results[..19].contains(&0) {
            v.push(H::claim_ix(&p, &p, &machine, &session, 0, None));
        }
        v.push(H::close_ix(&p, &p, &machine, &session, None));
        h.send(L1, &[&player], v).unwrap();
        // Creator withdraws after every 19-unit close (per-delta fee would be 0 each time).
        h.send(L1, &[&creator], vec![h.withdraw_revenue_ix(&c, &machine, None)]).unwrap();
    }
    let m: Machine = h.get(L1, machine);
    assert_eq!(m.revenue_settled, 38);
    assert_eq!(h.lamports(treasury) - t0, 38 * 500 / 10_000, "same fee as one withdrawal of 38");
}

/// Audit: re-buying a closed session PDA (same nonce) restarted request_id at 0, so a late VRF
/// delivery for the previous incarnation's request (whose randomness may already be public)
/// was accepted as the new pull's result. Request ids are now unique per incarnation.
#[test]
fn stale_callback_from_previous_session_incarnation_is_ignored() {
    let mut h = H::new();
    let creator = h.user(10 * SOL);
    let machine = h.live_machine(&creator, 4, 0, 0, 0, Pubkey::default(), SOL / 100, 0, &[(0, Pubkey::default(), SOL / 100, 5, 0), (0, Pubkey::default(), SOL / 50, 5, 0)]);
    let state = H::state_pda(&machine);
    let player = h.user(5 * SOL);
    let p = pk(&player);
    let burner = h.user(SOL / 10);
    let b = pk(&burner);
    let (session, v) = h.buy_ixs(&p, &machine, 77, 2, &b, None);
    h.send(L1, &[&player], v).unwrap();
    // Pull, then abort the in-flight request by finishing before the oracle delivers.
    h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 1, 1)]).unwrap();
    let old: Session = h.get(ER, session);
    assert_eq!(old.pending, 1);
    h.finish(&burner, &session).unwrap();
    h.send(L1, &[&player], vec![H::close_ix(&p, &p, &machine, &session, None)]).unwrap();
    assert!(h.data(L1, session).is_none(), "fully refunded and closed");

    // Same nonce again: same PDA, new incarnation.
    let (session2, v) = h.buy_ixs(&p, &machine, 77, 2, &b, None);
    assert_eq!(session2, session);
    h.send(L1, &[&player], v).unwrap();
    h.send(ER, &[&burner], vec![H::pull_ix(&b, &machine, &session, 1, 2)]).unwrap();
    let cur: Session = h.get(ER, session);
    assert_eq!(cur.pending, 1);
    assert_ne!(cur.request_id, old.request_id, "request ids never repeat across incarnations");

    // A late delivery of the OLD request (signed by the scoped identity) must be a no-op.
    h.svm.ephemeral_mut().set_sigverify(false);
    let late = ix(
        ixs::Resolve { randomness: [42; 32], request_id: old.request_id },
        acc::Resolve { vrf_program_identity: lootcade::VRF_SCOPED_IDENTITY, machine, machine_state: state, session },
    );
    let bh = h.svm.latest_blockhash_for(ER);
    let mut tx = Transaction::new_unsigned(Message::new(&[late], Some(&burner.pubkey())));
    tx.partial_sign(&[&burner], bh);
    let r = h.svm.send_transaction_to(ER, tx);
    h.svm.expire_blockhash_for(ER);
    h.svm.ephemeral_mut().set_sigverify(true);
    let m = r.expect("stale delivery must not error");
    assert!(m.logs.iter().any(|l| l.contains("stale")), "{:#?}", m.logs);
    let s: Session = h.get(ER, session);
    assert_eq!((s.pending, s.used), (1, 0), "old randomness not applied to the new pull");
}
