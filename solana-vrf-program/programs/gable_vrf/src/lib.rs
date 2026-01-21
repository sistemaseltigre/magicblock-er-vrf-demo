use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use anchor_lang::solana_program::hash::hashv;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::program_error::ProgramError;
use anchor_lang::solana_program::sysvar::slot_hashes;
use ephemeral_rollups_sdk::cpi::{delegate_account, undelegate_account, DelegateAccounts, DelegateConfig};
use ephemeral_rollups_sdk::ephem::commit_and_undelegate_accounts;
use ephemeral_rollups_sdk::consts::{MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID};
use ephemeral_vrf_sdk::anchor::VrfProgram;
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{create_request_randomness_ix, RequestRandomnessParams};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("5noZYmNbF6Y9btiFijLtacZTdLTNCoZ5yfbPKamHzTqA");

pub const PLAYER_SEED: &[u8] = b"player";
pub const PVP_SESSION_SEED: &[u8] = b"ps";
pub const PVP_RNG_SEED: &[u8] = b"pr";

#[program]
pub mod gable_vrf {
    use super::*;

pub fn init_player(ctx: Context<InitPlayer>) -> Result<()> {
        let p = &mut ctx.accounts.player;
        p.owner = ctx.accounts.owner.key();
        p.root = [0u8; 32];
        p.ver = 0;
        p.ctr = 0;
        Ok(())
    }
    
pub fn req_root(ctx: Context<ReqRoot>, caller_seed: [u8; 32]) -> Result<()> {
    let ix = create_request_randomness_ix(RequestRandomnessParams {
        payer: ctx.accounts.payer.key(),
        oracle_queue: ctx.accounts.oracle_queue.key(),

        callback_program_id: ID,
        callback_discriminator: instruction::ConsumeCb::DISCRIMINATOR.to_vec(),

        caller_seed,

        accounts_metas: Some(vec![SerializableAccountMeta {
            pubkey: ctx.accounts.player.key(),
            is_signer: false,
            is_writable: true,
        }]),
        ..Default::default()
    });

    let (_, bump) = Pubkey::try_find_program_address(
        &[ephemeral_vrf_sdk::consts::IDENTITY],
        &ID
    ).ok_or(ProgramError::InvalidSeeds)?;
    invoke_signed(
        &ix,
        &[
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.program_identity.to_account_info(),
            ctx.accounts.oracle_queue.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
            ctx.accounts.slot_hashes.to_account_info(),
        ],
        &[&[ephemeral_vrf_sdk::consts::IDENTITY, &[bump]]],
    )?;
    Ok(())
}


    pub fn consume_cb(
        ctx: Context<ConsumeCb>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let p = &mut ctx.accounts.player;
        p.root = randomness;
        p.ver = p.ver.saturating_add(1);
        p.ctr = 0;
        Ok(())
    }

    pub fn init_sess(
        ctx: Context<InitSess>,
        session_id: [u8; 32],
        player_a: Pubkey,
        player_b: Pubkey,
    ) -> Result<()> {
        let session = &mut ctx.accounts.sess;
        session.id = session_id;
        session.player_a = player_a;
        session.player_b = player_b;
        session.status = 0;
        session.ev_h = [0u8; 32];
        session.ev_c = 0;
        session.ts = Clock::get()?.unix_timestamp;
        Ok(())
    }

    pub fn init_rng(ctx: Context<InitRng>, session_id: [u8; 32]) -> Result<()> {
        let rng = &mut ctx.accounts.rng;
        rng.sid = session_id;
        rng.root = [0u8; 32];
        rng.ver = 0;
        rng.ctr = 0;
        Ok(())
    }

    pub fn del_pvp_sess(
        ctx: Context<DelPvpSess>,
        session_id: [u8; 32],
        commit_frequency_ms: u32,
    ) -> Result<()> {
        let seeds: &[&[u8]] = &[PVP_SESSION_SEED, session_id.as_ref()];
        let config = DelegateConfig {
            commit_frequency_ms,
            validator: None,
        };
        let del_accounts = DelegateAccounts {
            payer: &ctx.accounts.payer.to_account_info(),
            pda: &ctx.accounts.sess.to_account_info(),
            owner_program: &ctx.accounts.owner,
            buffer: &ctx.accounts.buf_sess,
            delegation_record: &ctx.accounts.del_rec_sess,
            delegation_metadata: &ctx.accounts.del_meta_sess,
            delegation_program: &ctx.accounts.del_prog,
            system_program: &ctx.accounts.sys.to_account_info(),
        };
        delegate_account(del_accounts, seeds, config)?;
        Ok(())
    }

    pub fn del_pvp_rng(
        ctx: Context<DelPvpRng>,
        session_id: [u8; 32],
        commit_frequency_ms: u32,
    ) -> Result<()> {
        let seeds: &[&[u8]] = &[PVP_RNG_SEED, session_id.as_ref()];
        let config = DelegateConfig {
            commit_frequency_ms,
            validator: None,
        };
        let del_accounts = DelegateAccounts {
            payer: &ctx.accounts.payer.to_account_info(),
            pda: &ctx.accounts.rng.to_account_info(),
            owner_program: &ctx.accounts.owner,
            buffer: &ctx.accounts.buf_rng,
            delegation_record: &ctx.accounts.del_rec_rng,
            delegation_metadata: &ctx.accounts.del_meta_rng,
            delegation_program: &ctx.accounts.del_prog,
            system_program: &ctx.accounts.sys.to_account_info(),
        };
        delegate_account(del_accounts, seeds, config)?;
        Ok(())
    }

pub fn req_pvp_root(
    ctx: Context<ReqPvpRoot>,
    _session_id: [u8; 32],
    caller_seed: [u8; 32],
) -> Result<()> {
    let ix = create_request_randomness_ix(RequestRandomnessParams {
        payer: ctx.accounts.payer.key(),
        oracle_queue: ctx.accounts.oracle_queue.key(),
        callback_program_id: ID,
        callback_discriminator: instruction::ConsumePvpCb::DISCRIMINATOR.to_vec(),
        caller_seed,
        accounts_metas: Some(vec![SerializableAccountMeta {
            pubkey: ctx.accounts.rng.key(),
            is_signer: false,
            is_writable: true,
        }]),
        ..Default::default()
    });
    let (_, bump) = Pubkey::try_find_program_address(
        &[ephemeral_vrf_sdk::consts::IDENTITY],
        &ID
    ).ok_or(ProgramError::InvalidSeeds)?;
    invoke_signed(
        &ix,
        &[
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.program_identity.to_account_info(),
            ctx.accounts.oracle_queue.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
            ctx.accounts.slot_hashes.to_account_info(),
        ],
        &[&[ephemeral_vrf_sdk::consts::IDENTITY, &[bump]]],
    )?;
    Ok(())
}

pub fn req_pvp_root_er(
    ctx: Context<ReqPvpRootEr>,
    _session_id: [u8; 32],
    caller_seed: [u8; 32],
) -> Result<()> {
    let ix = create_request_randomness_ix(RequestRandomnessParams {
        payer: ctx.accounts.payer.key(),
        oracle_queue: ctx.accounts.oracle_queue.key(),
        callback_program_id: ID,
        callback_discriminator: instruction::ConsumePvpCb::DISCRIMINATOR.to_vec(),
        caller_seed,
        accounts_metas: Some(vec![SerializableAccountMeta {
            pubkey: ctx.accounts.rng.key(),
            is_signer: false,
            is_writable: true,
        }]),
        ..Default::default()
    });
    ctx.accounts
        .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
    Ok(())
}

    pub fn consume_pvp_cb(
        ctx: Context<ConsumePvpCb>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let rng = &mut ctx.accounts.rng;
        rng.root = randomness;
        rng.ver = rng.ver.saturating_add(1);
        rng.ctr = 0;
        Ok(())
    }

    pub fn rec_evt(
        ctx: Context<RecEvt>,
        session_id: [u8; 32],
        event_data: Vec<u8>,
    ) -> Result<()> {
        require!(event_data.len() <= 256, GableError::EventTooLarge);
        let session = &mut ctx.accounts.sess;
        require!(session.id == session_id, GableError::InvalidSession);

        let prev = session.ev_h;
        let new_hash = hashv(&[&prev, &event_data]).to_bytes();
        session.ev_h = new_hash;
        session.ev_c = session.ev_c.saturating_add(1);
        Ok(())
    }

    pub fn close_pvp_session(
        ctx: Context<ClosePvpSession>,
        _session_id: [u8; 32],
    ) -> Result<()> {
        let payer = &ctx.accounts.payer.to_account_info();
        let sess_info = ctx.accounts.sess.to_account_info();
        let rng_info = ctx.accounts.rng.to_account_info();
        let magic_context = &ctx.accounts.magic_context.to_account_info();
        let magic_program = &ctx.accounts.magic_program.to_account_info();

        commit_and_undelegate_accounts(
            payer,
            vec![&sess_info, &rng_info],
            magic_context,
            magic_program,
        )?;
        Ok(())
    }

    pub fn undelegate(
        ctx: Context<Undelegate>,
        account_seeds: Vec<Vec<u8>>,
    ) -> Result<()> {
        let acct = &ctx.accounts.acct;
        let buf = &ctx.accounts.buf;
        let payer = &ctx.accounts.payer;
        let sys = &ctx.accounts.sys;

        undelegate_account(
            acct,
            &id(),
            buf,
            payer,
            sys,
            account_seeds,
        )?;
        Ok(())
    }
}

#[account]
pub struct Player {
    pub owner: Pubkey,
    pub root: [u8; 32],
    pub ver: u32,
    pub ctr: u32,
}
impl Player {
    pub const SIZE: usize = 32 + 32 + 4 + 4;
}

#[account]
pub struct PvpSess {
    pub id: [u8; 32],
    pub player_a: Pubkey,
    pub player_b: Pubkey,
    pub status: u8,
    pub ev_h: [u8; 32],
    pub ev_c: u32,
    pub ts: i64,
}
impl PvpSess {
    pub const SIZE: usize = 32 + 32 + 32 + 1 + 32 + 4 + 8;
}

#[account]
pub struct PvpRng {
    pub sid: [u8; 32],
    pub root: [u8; 32],
    pub ver: u32,
    pub ctr: u32,
}
impl PvpRng {
    pub const SIZE: usize = 32 + 32 + 4 + 4;
}

#[derive(Accounts)]
pub struct InitPlayer<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub owner: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = 8 + Player::SIZE,
        seeds = [PLAYER_SEED, owner.key().as_ref()],
        bump
    )]
    pub player: Account<'info, Player>,

    pub system_program: Program<'info, System>,
}

#[vrf]
#[derive(Accounts)]
pub struct ReqRoot<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub owner: Signer<'info>,

    #[account(
        mut,
        seeds = [PLAYER_SEED, owner.key().as_ref()],
        bump
    )]
    pub player: Account<'info, Player>,

    /// CHECK: MagicBlock default queue
    #[account(mut, address = ephemeral_vrf_sdk::consts::DEFAULT_QUEUE)]
    pub oracle_queue: AccountInfo<'info>,

    pub vrf_program: Program<'info, VrfProgram>,

    /// CHECK: caller program identity PDA
    #[account(
        seeds = [ephemeral_vrf_sdk::consts::IDENTITY],
        bump
    )]
    pub program_identity: AccountInfo<'info>,

    /// CHECK: Slot hashes sysvar
    #[account(address = slot_hashes::ID)]
    pub slot_hashes: AccountInfo<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ConsumeCb<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_id: Signer<'info>,

    #[account(mut)]
    pub player: Account<'info, Player>,
}

#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct InitSess<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = 8 + PvpSess::SIZE,
        seeds = [PVP_SESSION_SEED, session_id.as_ref()],
        bump
    )]
    pub sess: Account<'info, PvpSess>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct InitRng<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = 8 + PvpRng::SIZE,
        seeds = [PVP_RNG_SEED, session_id.as_ref()],
        bump
    )]
    pub rng: Account<'info, PvpRng>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct DelPvpSess<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [PVP_SESSION_SEED, session_id.as_ref()],
        bump
    )]
    pub sess: Account<'info, PvpSess>,

    /// CHECK: buffer PDA
    #[account(
        mut,
        seeds = [b"buffer", sess.key().as_ref()],
        bump,
        seeds::program = owner.key()
    )]
    pub buf_sess: AccountInfo<'info>,

    /// CHECK: delegation record PDA
    #[account(
        mut,
        seeds = [b"delegation", sess.key().as_ref()],
        bump,
        seeds::program = del_prog.key()
    )]
    pub del_rec_sess: AccountInfo<'info>,

    /// CHECK: delegation metadata PDA
    #[account(
        mut,
        seeds = [b"delegation-metadata", sess.key().as_ref()],
        bump,
        seeds::program = del_prog.key()
    )]
    pub del_meta_sess: AccountInfo<'info>,

    /// CHECK: owner program
    #[account(address = crate::id())]
    pub owner: AccountInfo<'info>,

    /// CHECK: delegation program
    #[account(address = ephemeral_rollups_sdk::id())]
    pub del_prog: AccountInfo<'info>,

    pub sys: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct DelPvpRng<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [PVP_RNG_SEED, session_id.as_ref()],
        bump
    )]
    pub rng: Account<'info, PvpRng>,

    /// CHECK: buffer PDA
    #[account(
        mut,
        seeds = [b"buffer", rng.key().as_ref()],
        bump,
        seeds::program = owner.key()
    )]
    pub buf_rng: AccountInfo<'info>,

    /// CHECK: delegation record PDA
    #[account(
        mut,
        seeds = [b"delegation", rng.key().as_ref()],
        bump,
        seeds::program = del_prog.key()
    )]
    pub del_rec_rng: AccountInfo<'info>,

    /// CHECK: delegation metadata PDA
    #[account(
        mut,
        seeds = [b"delegation-metadata", rng.key().as_ref()],
        bump,
        seeds::program = del_prog.key()
    )]
    pub del_meta_rng: AccountInfo<'info>,

    /// CHECK: owner program
    #[account(address = crate::id())]
    pub owner: AccountInfo<'info>,

    /// CHECK: delegation program
    #[account(address = ephemeral_rollups_sdk::id())]
    pub del_prog: AccountInfo<'info>,

    pub sys: Program<'info, System>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct ReqPvpRoot<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [PVP_RNG_SEED, session_id.as_ref()],
        bump
    )]
    pub rng: Account<'info, PvpRng>,

    /// CHECK: MagicBlock default queue
    #[account(mut, address = ephemeral_vrf_sdk::consts::DEFAULT_QUEUE)]
    pub oracle_queue: AccountInfo<'info>,

    pub vrf_program: Program<'info, VrfProgram>,

    /// CHECK: caller program identity PDA
    #[account(
        seeds = [ephemeral_vrf_sdk::consts::IDENTITY],
        bump
    )]
    pub program_identity: AccountInfo<'info>,

    /// CHECK: Slot hashes sysvar
    #[account(address = slot_hashes::ID)]
    pub slot_hashes: AccountInfo<'info>,

    pub system_program: Program<'info, System>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct ReqPvpRootEr<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [PVP_RNG_SEED, session_id.as_ref()],
        bump
    )]
    pub rng: Account<'info, PvpRng>,

    /// CHECK: MagicBlock ephemeral queue (ER)
    #[account(mut, address = ephemeral_vrf_sdk::consts::DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: AccountInfo<'info>,

    pub vrf_program: Program<'info, VrfProgram>,

    /// CHECK: caller program identity PDA
    #[account(
        seeds = [ephemeral_vrf_sdk::consts::IDENTITY],
        bump
    )]
    pub program_identity: AccountInfo<'info>,

    /// CHECK: Slot hashes sysvar
    #[account(address = slot_hashes::ID)]
    pub slot_hashes: AccountInfo<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ConsumePvpCb<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_id: Signer<'info>,

    #[account(mut)]
    pub rng: Account<'info, PvpRng>,
}

#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct RecEvt<'info> {
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [PVP_SESSION_SEED, session_id.as_ref()],
        bump
    )]
    pub sess: Account<'info, PvpSess>,
}

#[derive(Accounts)]
#[instruction(session_id: [u8; 32])]
pub struct ClosePvpSession<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [PVP_SESSION_SEED, session_id.as_ref()],
        bump
    )]
    pub sess: Account<'info, PvpSess>,

    #[account(
        mut,
        seeds = [PVP_RNG_SEED, session_id.as_ref()],
        bump
    )]
    pub rng: Account<'info, PvpRng>,

    /// CHECK: Magic context account
    #[account(address = MAGIC_CONTEXT_ID)]
    pub magic_context: AccountInfo<'info>,

    /// CHECK: Magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct Undelegate<'info> {
    /// CHECK: delegated account
    #[account(mut)]
    pub acct: AccountInfo<'info>,
    /// CHECK: undelegate buffer
    #[account()]
    pub buf: AccountInfo<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub sys: Program<'info, System>,
}

#[error_code]
pub enum GableError {
    #[msg("Event payload is too large.")]
    EventTooLarge,
    #[msg("Invalid session id.")]
    InvalidSession,
}
