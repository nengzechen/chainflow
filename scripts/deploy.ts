import { ethers } from "hardhat";
import { parseUnits } from "ethers";

/**
 * ChainFlow deployment script.
 *
 * Deployment order (respects constructor dependencies):
 *   1. CFToken
 *   2. KYBRegistry
 *   3. InvoiceNFT
 *   4. LendingPool
 *   5. InvoiceFactory
 *   6. AuctionEngine
 *   7. TrancheVault
 *   8. LogisticsConsumer (skip on local, needs Chainlink router)
 *   9. CrossChainPayment (skip on local, needs CCIP router)
 *  10. GovernorDAO + Timelock
 *  11. Wire up roles
 */
async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying with:", deployer.address);
  console.log("Balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)));

  const network = await ethers.provider.getNetwork();
  const isLocal = network.chainId === 31337n;
  console.log(`Network: ${network.name} (chainId: ${network.chainId})`);

  // ── Mock USDC on local ─────────────────────────────────────────────────────
  let usdcAddress: string;
  if (isLocal) {
    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const usdc = await MockERC20.deploy("USD Coin", "USDC", 6);
    await usdc.waitForDeployment();
    usdcAddress = await usdc.getAddress();
    console.log("MockUSDC deployed to:", usdcAddress);
  } else {
    // Arbitrum Sepolia USDC
    usdcAddress = "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d";
  }

  // ── 1. CFToken ─────────────────────────────────────────────────────────────
  const CFToken = await ethers.getContractFactory("CFToken");
  const cfToken = await CFToken.deploy(deployer.address);
  await cfToken.waitForDeployment();
  const cfTokenAddr = await cfToken.getAddress();
  console.log("CFToken:", cfTokenAddr);

  // ── 2. KYBRegistry ─────────────────────────────────────────────────────────
  const KYBRegistry = await ethers.getContractFactory("KYBRegistry");
  const kybRegistry = await KYBRegistry.deploy(deployer.address);
  await kybRegistry.waitForDeployment();
  const kybAddr = await kybRegistry.getAddress();
  console.log("KYBRegistry:", kybAddr);

  // ── 3. InvoiceNFT ──────────────────────────────────────────────────────────
  const InvoiceNFT = await ethers.getContractFactory("InvoiceNFT");
  const invoiceNFT = await InvoiceNFT.deploy(deployer.address);
  await invoiceNFT.waitForDeployment();
  const invoiceNFTAddr = await invoiceNFT.getAddress();
  console.log("InvoiceNFT:", invoiceNFTAddr);

  // ── 4. LendingPool ─────────────────────────────────────────────────────────
  const treasury = deployer.address; // replace with DAO timelock in production
  const LendingPool = await ethers.getContractFactory("LendingPool");
  const lendingPool = await LendingPool.deploy(
    deployer.address,
    usdcAddress,
    invoiceNFTAddr,
    kybAddr,
    cfTokenAddr,
    treasury
  );
  await lendingPool.waitForDeployment();
  const lendingPoolAddr = await lendingPool.getAddress();
  console.log("LendingPool:", lendingPoolAddr);

  // ── 5. InvoiceFactory ──────────────────────────────────────────────────────
  const InvoiceFactory = await ethers.getContractFactory("InvoiceFactory");
  const invoiceFactory = await InvoiceFactory.deploy(
    deployer.address,
    invoiceNFTAddr,
    kybAddr,
    deployer.address // fee recipient
  );
  await invoiceFactory.waitForDeployment();
  const invoiceFactoryAddr = await invoiceFactory.getAddress();
  console.log("InvoiceFactory:", invoiceFactoryAddr);

  // ── 6. AuctionEngine ───────────────────────────────────────────────────────
  const AuctionEngine = await ethers.getContractFactory("AuctionEngine");
  const auctionEngine = await AuctionEngine.deploy(
    deployer.address,
    usdcAddress,
    lendingPoolAddr,
    invoiceNFTAddr,
    kybAddr
  );
  await auctionEngine.waitForDeployment();
  const auctionEngineAddr = await auctionEngine.getAddress();
  console.log("AuctionEngine:", auctionEngineAddr);

  // ── 7. TrancheVault ────────────────────────────────────────────────────────
  const TrancheVault = await ethers.getContractFactory("TrancheVault");
  const trancheVault = await TrancheVault.deploy(
    deployer.address,
    usdcAddress,
    "https://api.chainflow.io/tranche/{id}.json"
  );
  await trancheVault.waitForDeployment();
  const trancheVaultAddr = await trancheVault.getAddress();
  console.log("TrancheVault:", trancheVaultAddr);

  // ── 8. Timelock + GovernorDAO ──────────────────────────────────────────────
  const TimelockController = await ethers.getContractFactory("TimelockController");
  const timelock = await TimelockController.deploy(
    2 * 24 * 3600,   // 2 day min delay
    [],              // proposers — set after governor deployed
    [],              // executors — set after governor deployed
    deployer.address // admin (will be renounced)
  );
  await timelock.waitForDeployment();
  const timelockAddr = await timelock.getAddress();
  console.log("Timelock:", timelockAddr);

  const GovernorDAO = await ethers.getContractFactory("GovernorDAO");
  const governor = await GovernorDAO.deploy(cfTokenAddr, timelockAddr);
  await governor.waitForDeployment();
  const governorAddr = await governor.getAddress();
  console.log("GovernorDAO:", governorAddr);

  // ── 9. Wire up roles ───────────────────────────────────────────────────────
  console.log("\nWiring roles...");

  const MINTER_ROLE   = ethers.keccak256(ethers.toUtf8Bytes("MINTER_ROLE"));
  const LENDER_ROLE   = ethers.keccak256(ethers.toUtf8Bytes("LENDER_ROLE"));
  const ORACLE_ROLE   = ethers.keccak256(ethers.toUtf8Bytes("ORACLE_ROLE"));
  const AUCTION_ROLE  = ethers.keccak256(ethers.toUtf8Bytes("AUCTION_ROLE"));
  const MANAGER_ROLE  = ethers.keccak256(ethers.toUtf8Bytes("MANAGER_ROLE"));
  const REVOKER_ROLE  = ethers.keccak256(ethers.toUtf8Bytes("REVOKER_ROLE"));

  // InvoiceNFT: factory can mint, lendingPool is lender
  await invoiceNFT.grantRole(MINTER_ROLE, invoiceFactoryAddr);
  await invoiceNFT.grantRole(LENDER_ROLE, lendingPoolAddr);

  // LendingPool: auctionEngine can originate loans
  await lendingPool.grantRole(AUCTION_ROLE, auctionEngineAddr);

  // CFToken: lendingPool can mint rewards
  await cfToken.grantRole(MINTER_ROLE, lendingPoolAddr);

  // KYBRegistry: lendingPool can record defaults
  await kybRegistry.grantRole(REVOKER_ROLE, lendingPoolAddr);

  // TrancheVault: lendingPool manages tranches
  await trancheVault.grantRole(MANAGER_ROLE, lendingPoolAddr);

  console.log("Roles configured.");

  // ── 10. Initial CFT allocation ─────────────────────────────────────────────
  if (isLocal) {
    console.log("\nMinting initial CFT allocations (local only)...");
    await cfToken.allocate(deployer.address, parseUnits("5000000", 18));   // 5M community airdrop
    console.log("5M CFT minted to deployer.");
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n=== Deployment Summary ===");
  const addresses = {
    USDC:           usdcAddress,
    CFToken:        cfTokenAddr,
    KYBRegistry:    kybAddr,
    InvoiceNFT:     invoiceNFTAddr,
    LendingPool:    lendingPoolAddr,
    InvoiceFactory: invoiceFactoryAddr,
    AuctionEngine:  auctionEngineAddr,
    TrancheVault:   trancheVaultAddr,
    Timelock:       timelockAddr,
    GovernorDAO:    governorAddr,
  };
  console.log(JSON.stringify(addresses, null, 2));

  return addresses;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
