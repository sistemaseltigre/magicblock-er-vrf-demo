use anchor_lang::prelude::*;
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{create_request_randomness_ix, RequestRandomnessParams};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("9aQ57ajJjUcoLLF698b9gTtg5jdeB5P9XrRxT4QmLTik");

pub const PLAYER_SEED: &[u8] = b"player";

#[program]
pub mod gable_vrf {
    use super::*;

    /// Initialize player VRF state
    pub fn init_player(ctx: Context<InitPlayer>) -> Result<()> {
        let p = &mut ctx.accounts.player;
        p.owner = ctx.accounts.owner.key();
        p.root_randomness = [0u8; 32];
        p.root_version = 0;
        p.derive_counter = 0;
        msg!("✅ Player VRF state initialized for {}", p.owner);
        Ok(())
    }

    /// Request new VRF root randomness (called every 10 kills from backend)
    pub fn request_new_root(
        ctx: Context<RequestNewRoot>,
        caller_seed: [u8; 32],
    ) -> Result<()> {
        msg!("🎲 Requesting new VRF root randomness");
        
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),

            callback_program_id: ID,
            callback_discriminator: instruction::consume_root_callback::DISCRIMINATOR.to_vec(),

            caller_seed,

            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: ctx.accounts.player.key(),
                is_signer: false,
                is_writable: true,
            }]),
            ..Default::default()
        });

        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        
        msg!("✅ VRF request sent to MagicBlock oracle");
        Ok(())
    }

    /// Callback from MagicBlock VRF oracle with randomness result
    pub fn consume_root_callback(
        ctx: Context<ConsumeRootCallback>,
        randomness: [u8; 32],
    ) -> Result<()> {
        msg!("🎯 VRF callback received with randomness");
        
        let p = &mut ctx.accounts.player;
        p.root_randomness = randomness;
        p.root_version = p.root_version.saturating_add(1);
        p.derive_counter = 0; // Reset counter for new root
        
        msg!("✅ Root randomness updated");
        msg!("   Version: {}", p.root_version);
        msg!("   Randomness: {:?}", &randomness[0..8]);
        
        Ok(())
    }

    /// Bump derive counter (optional, for on-chain verification)
    pub fn bump_derive_counter(ctx: Context<BumpCounter>, n: u32) -> Result<()> {
        let p = &mut ctx.accounts.player;
        p.derive_counter = p.derive_counter.saturating_add(n);
        msg!("Counter bumped to {}", p.derive_counter);
        Ok(())
    }
}

// ============================================================================
// State
// ============================================================================

#[account]
pub struct Player {
    pub owner: Pubkey,           // 32 bytes
    pub root_randomness: [u8; 32], // 32 bytes - VRF root seed
    pub root_version: u32,       // 4 bytes - increments with each VRF request
    pub derive_counter: u32,     // 4 bytes - for deterministic derivation
}

impl Player {
    pub const SIZE: usize = 32 + 32 + 4 + 4; // 72 bytes
}

// ============================================================================
// Contexts
// ============================================================================

#[derive(Accounts)]
pub struct InitPlayer<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    
    pub owner: Signer<'info>,

    #[account(
        init_if_needed,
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
pub struct RequestNewRoot<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    pub owner: Signer<'info>,

    #[account(
        mut,
        seeds = [PLAYER_SEED, owner.key().as_ref()],
        bump
    )]
    pub player: Account<'info, Player>,

    /// CHECK: MagicBlock default oracle queue
    #[account(mut, address = ephemeral_vrf_sdk::consts::DEFAULT_QUEUE)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct ConsumeRootCallback<'info> {
    /// CHECK: VRF program identity (MagicBlock oracle)
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub player: Account<'info, Player>,
}

#[derive(Accounts)]
pub struct BumpCounter<'info> {
    pub owner: Signer<'info>,
    
    #[account(
        mut,
        seeds = [PLAYER_SEED, owner.key().as_ref()],
        bump,
        has_one = owner
    )]
    pub player: Account<'info, Player>,
}
