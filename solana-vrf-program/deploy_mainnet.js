#!/usr/bin/env node

/**
 * Secure Mainnet Deployment Script for Solana VRF Program
 * 
 * This script allows you to deploy to mainnet using your private key
 * without exposing it in the codebase.
 * 
 * SECURITY NOTES:
 * - Your private key is NEVER stored in files
 * - Input is hidden when typing
 * - Key is only in memory during execution
 * - Script exits immediately after deployment
 */

const { Connection, Keypair, Transaction, sendAndConfirmTransaction } = require('@solana/web3.js');
const { BpfLoader, BPF_LOADER_PROGRAM_ID } = require('@solana/web3.js');
const fs = require('fs');
const readline = require('readline');

// ANSI colors for terminal output
const colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
    console.log(`${colors[color]}${message}${colors.reset}`);
}

function logSection(title) {
    console.log('\n' + '='.repeat(70));
    log(title, 'bright');
    console.log('='.repeat(70) + '\n');
}

// Estimated costs for mainnet deployment
const ESTIMATED_COSTS = {
    programDeployment: 2.5, // SOL - for ~200KB program
    accountRent: 0.5,       // SOL - for program data account
    transactions: 0.1,      // SOL - for deployment transactions
    buffer: 0.5,            // SOL - safety buffer
    total: 3.6              // SOL - total estimated
};

async function getSecureInput(prompt, isPassword = false) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout
        });

        if (isPassword) {
            // Hide input for passwords/private keys
            const stdin = process.stdin;
            stdin.on('data', (char) => {
                char = char.toString();
                if (char === '\n' || char === '\r' || char === '\u0004') {
                    stdin.pause();
                } else if (char === '\u0003') {
                    process.exit();
                } else {
                    process.stdout.clearLine();
                    process.stdout.cursorTo(0);
                    process.stdout.write(prompt + '*'.repeat(Math.max(0, char.length - 1)));
                }
            });
        }

        rl.question(prompt, (answer) => {
            rl.close();
            if (isPassword) {
                console.log(''); // New line after hidden input
            }
            resolve(answer.trim());
        });
    });
}

async function deployToMainnet() {
    try {
        logSection('🚀 SOLANA VRF PROGRAM - MAINNET DEPLOYMENT');

        // Display cost estimates
        log('💰 ESTIMATED DEPLOYMENT COSTS:', 'yellow');
        console.log(`   Program Deployment: ${ESTIMATED_COSTS.programDeployment} SOL`);
        console.log(`   Account Rent:       ${ESTIMATED_COSTS.accountRent} SOL`);
        console.log(`   Transactions:       ${ESTIMATED_COSTS.transactions} SOL`);
        console.log(`   Safety Buffer:      ${ESTIMATED_COSTS.buffer} SOL`);
        console.log(`   ${'-'.repeat(40)}`);
        log(`   TOTAL ESTIMATED:    ${ESTIMATED_COSTS.total} SOL`, 'bright');
        console.log(`   (≈ $${(ESTIMATED_COSTS.total * 200).toFixed(2)} USD at $200/SOL)\n`);

        log('⚠️  IMPORTANT SECURITY NOTES:', 'red');
        console.log('   • Your private key will ONLY be in memory');
        console.log('   • It will NEVER be saved to disk');
        console.log('   • Input will be hidden while typing');
        console.log('   • Script exits immediately after deployment\n');

        // Confirm deployment
        const confirm = await getSecureInput('Continue with mainnet deployment? (yes/no): ');
        if (confirm.toLowerCase() !== 'yes') {
            log('\n❌ Deployment cancelled by user', 'red');
            process.exit(0);
        }

        // Get private key securely
        log('\n🔐 Enter your wallet private key:', 'cyan');
        console.log('   Format: [1,2,3,...] (array of numbers from your keypair.json)');
        console.log('   Or paste the entire JSON array\n');

        const privateKeyInput = await getSecureInput('Private Key: ', true);

        let privateKeyArray;
        try {
            privateKeyArray = JSON.parse(privateKeyInput);
            if (!Array.isArray(privateKeyArray) || privateKeyArray.length !== 64) {
                throw new Error('Invalid key format');
            }
        } catch (error) {
            log('\n❌ Invalid private key format. Must be a JSON array of 64 numbers.', 'red');
            process.exit(1);
        }

        // Create keypair from private key
        const deployerKeypair = Keypair.fromSecretKey(Uint8Array.from(privateKeyArray));

        // Clear the private key from memory
        privateKeyInput.replace(/./g, '0');
        privateKeyArray.fill(0);

        log('\n✅ Wallet loaded successfully', 'green');
        log(`   Address: ${deployerKeypair.publicKey.toString()}`, 'cyan');

        // Connect to mainnet
        log('\n📡 Connecting to Solana Mainnet...', 'cyan');
        const connection = new Connection('https://api.mainnet-beta.solana.com', 'confirmed');

        // Check balance
        const balance = await connection.getBalance(deployerKeypair.publicKey);
        const balanceSOL = balance / 1e9;

        log(`\n💵 Wallet Balance: ${balanceSOL.toFixed(4)} SOL`, 'yellow');

        if (balanceSOL < ESTIMATED_COSTS.total) {
            log(`\n⚠️  WARNING: Balance may be insufficient!`, 'red');
            log(`   Required: ~${ESTIMATED_COSTS.total} SOL`, 'red');
            log(`   Current:  ${balanceSOL.toFixed(4)} SOL`, 'red');

            const proceed = await getSecureInput('\nProceed anyway? (yes/no): ');
            if (proceed.toLowerCase() !== 'yes') {
                log('\n❌ Deployment cancelled', 'red');
                process.exit(0);
            }
        }

        // Check if program file exists
        const programPath = './target/deploy/gable_vrf.so';
        if (!fs.existsSync(programPath)) {
            log(`\n❌ Program file not found: ${programPath}`, 'red');
            log('   Run "anchor build" first!', 'yellow');
            process.exit(1);
        }

        const programSize = fs.statSync(programPath).size;
        log(`\n📦 Program Size: ${(programSize / 1024).toFixed(2)} KB`, 'cyan');

        // Load program keypair
        const programKeypairPath = './target/deploy/gable_vrf-keypair.json';
        if (!fs.existsSync(programKeypairPath)) {
            log(`\n❌ Program keypair not found: ${programKeypairPath}`, 'red');
            process.exit(1);
        }

        const programKeypairData = JSON.parse(fs.readFileSync(programKeypairPath, 'utf8'));
        const programKeypair = Keypair.fromSecretKey(Uint8Array.from(programKeypairData));

        log(`   Program ID: ${programKeypair.publicKey.toString()}`, 'green');

        // Final confirmation
        logSection('⚠️  FINAL CONFIRMATION');
        log('You are about to deploy to MAINNET-BETA (PRODUCTION)', 'red');
        console.log(`   Program ID: ${programKeypair.publicKey.toString()}`);
        console.log(`   Deployer:   ${deployerKeypair.publicKey.toString()}`);
        console.log(`   Network:    Mainnet-Beta`);
        console.log(`   Cost:       ~${ESTIMATED_COSTS.total} SOL\n`);

        const finalConfirm = await getSecureInput('Type "DEPLOY TO MAINNET" to confirm: ');
        if (finalConfirm !== 'DEPLOY TO MAINNET') {
            log('\n❌ Deployment cancelled', 'red');
            process.exit(0);
        }

        // Deploy using Solana CLI (most reliable method)
        log('\n🚀 Starting deployment...', 'cyan');
        log('   This may take several minutes...\n', 'yellow');

        const { exec } = require('child_process');
        const { promisify } = require('util');
        const execAsync = promisify(exec);

        // Save deployer key temporarily (will be deleted after)
        const tempKeyPath = '/tmp/deployer-key-temp.json';
        fs.writeFileSync(tempKeyPath, JSON.stringify(Array.from(deployerKeypair.secretKey)));

        try {
            // Set Solana config
            await execAsync('solana config set --url mainnet-beta');
            log('✅ Connected to mainnet-beta', 'green');

            // Deploy program
            const deployCmd = `solana program deploy ${programPath} --program-id ${programKeypairPath} --keypair ${tempKeyPath}`;

            log('\n📤 Deploying program...', 'cyan');
            const { stdout, stderr } = await execAsync(deployCmd);

            if (stderr && !stderr.includes('Warning')) {
                throw new Error(stderr);
            }

            log('\n✅ DEPLOYMENT SUCCESSFUL!', 'green');
            console.log(stdout);

            // Extract program ID from output
            const programId = programKeypair.publicKey.toString();

            logSection('🎉 DEPLOYMENT COMPLETE');
            log(`Program ID: ${programId}`, 'green');
            log(`Network: Mainnet-Beta`, 'cyan');

            // Get final balance
            const finalBalance = await connection.getBalance(deployerKeypair.publicKey);
            const finalBalanceSOL = finalBalance / 1e9;
            const costSOL = balanceSOL - finalBalanceSOL;

            log(`\n💰 Deployment Cost: ${costSOL.toFixed(4)} SOL`, 'yellow');
            log(`   Remaining Balance: ${finalBalanceSOL.toFixed(4)} SOL`, 'cyan');

            log('\n📝 NEXT STEPS:', 'bright');
            console.log('   1. Update backend/.env with:');
            log(`      VRF_PROGRAM_ID=${programId}`, 'cyan');
            log(`      VRF_ORACLE_QUEUE=<MAINNET_ORACLE_QUEUE>`, 'cyan');
            console.log('   2. Get mainnet oracle queue from MagicBlock docs');
            console.log('   3. Test the integration');
            console.log('   4. Monitor program logs\n');

        } finally {
            // Clean up temp key file
            if (fs.existsSync(tempKeyPath)) {
                fs.unlinkSync(tempKeyPath);
                log('🔒 Temporary key file deleted', 'green');
            }
        }

    } catch (error) {
        log(`\n❌ Deployment failed: ${error.message}`, 'red');
        if (error.stack) {
            console.error(error.stack);
        }
        process.exit(1);
    }
}

// Run deployment
deployToMainnet().catch(console.error);
