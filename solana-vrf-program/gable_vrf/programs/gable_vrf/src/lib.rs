use anchor_lang::prelude::*;

declare_id!("13UarAW4bkL2Bz6T7fqxLrJcPtHriaGXRceChXfji4Fw");

#[program]
pub mod gable_vrf {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        msg!("Greetings from: {:?}", ctx.program_id);
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Initialize {}
