import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { parseUnits } from "ethers";

/**
 * Integration test: full happy path from invoice creation → auction → loan → repayment.
 */
describe("Full Lending Flow (Integration)", () => {
  async function fullDeployFixture() {
    const [admin, supplier, buyer, lender1, lender2, oracle] = await ethers.getSigners();

    // Deploy MockUSDC
    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const usdc = await MockERC20.deploy("USD Coin", "USDC", 6);
    await usdc.waitForDeployment();

    // Deploy all contracts
    const CFToken     = await ethers.getContractFactory("CFToken");
    const cfToken     = await CFToken.deploy(admin.address);

    const KYBRegistry = await ethers.getContractFactory("KYBRegistry");
    const kyb         = await KYBRegistry.deploy(admin.address);

    const InvoiceNFT  = await ethers.getContractFactory("InvoiceNFT");
    const invoiceNFT  = await InvoiceNFT.deploy(admin.address);

    const LendingPool = await ethers.getContractFactory("LendingPool");
    const pool        = await LendingPool.deploy(
      admin.address, await usdc.getAddress(), await invoiceNFT.getAddress(),
      await kyb.getAddress(), await cfToken.getAddress(), admin.address
    );

    const InvoiceFactory = await ethers.getContractFactory("InvoiceFactory");
    const factory = await InvoiceFactory.deploy(
      admin.address, await invoiceNFT.getAddress(), await kyb.getAddress(), admin.address
    );

    const AuctionEngine = await ethers.getContractFactory("AuctionEngine");
    const auction = await AuctionEngine.deploy(
      admin.address, await usdc.getAddress(), await pool.getAddress(),
      await invoiceNFT.getAddress(), await kyb.getAddress()
    );

    // Wire roles
    await invoiceNFT.grantRole(await invoiceNFT.MINTER_ROLE(), await factory.getAddress());
    await invoiceNFT.grantRole(await invoiceNFT.LENDER_ROLE(), await pool.getAddress());
    await invoiceNFT.grantRole(await invoiceNFT.ORACLE_ROLE(), oracle.address);
    await pool.grantRole(await pool.AUCTION_ROLE(), await auction.getAddress());
    await pool.grantRole(await pool.ORACLE_ROLE(), oracle.address);
    await cfToken.grantRole(await cfToken.MINTER_ROLE(), await pool.getAddress());
    await kyb.grantRole(await kyb.REVOKER_ROLE(), await pool.getAddress());

    // KYB verify supplier and buyer
    await kyb.verify(supplier.address, "Supplier Co", "CN", 3, 365);
    await kyb.verify(buyer.address,    "Buyer Inc",   "US", 4, 365);

    // Fund lenders with USDC
    const lenderAmount = parseUnits("100000", 6); // $100k each
    await usdc.mint(lender1.address, lenderAmount);
    await usdc.mint(lender2.address, lenderAmount);
    await usdc.mint(buyer.address,   parseUnits("50000", 6)); // for repayment

    return { usdc, cfToken, kyb, invoiceNFT, pool, factory, auction,
             admin, supplier, buyer, lender1, lender2, oracle };
  }

  it("Full happy path: invoice → auction → loan → delivery → repayment", async () => {
    const { usdc, cfToken, invoiceNFT, pool, factory, auction,
            supplier, buyer, lender1, lender2, oracle } = await loadFixture(fullDeployFixture);

    const poolAddr    = await pool.getAddress();
    const auctionAddr = await auction.getAddress();

    // ── Step 1: Supplier proposes invoice ──────────────────────────────────
    const faceValue = parseUnits("20000", 6); // $20k invoice
    const dueAt     = BigInt(await time.latest()) + BigInt(60 * 24 * 3600); // 60 days
    const docHash   = ethers.keccak256(ethers.toUtf8Bytes("po_12345"));

    const proposeTx = await factory.connect(supplier).proposeInvoice(
      buyer.address, faceValue, dueAt, docHash, "ipfs://QmInvoice001"
    );
    await proposeTx.wait();

    // ── Step 2: Buyer approves, minting the NFT ───────────────────────────
    const approveTx = await factory.connect(buyer).approveInvoice(0n);
    await approveTx.wait();

    const tokenId = 0n;
    expect(await invoiceNFT.ownerOf(tokenId)).to.equal(supplier.address);
    expect((await invoiceNFT.getInvoice(tokenId)).status).to.equal(0); // ISSUED

    // ── Step 3: Supplier creates auction ─────────────────────────────────
    const requestedAmount = parseUnits("18000", 6); // 90% of invoice
    const maxApr          = 1500n; // 15% max

    // Supplier must approve AuctionEngine to take NFT (not needed for our flow,
    // pledge is done by LendingPool which has LENDER_ROLE)

    await auction.connect(supplier).createAuction(tokenId, requestedAmount, maxApr);
    const auctionId = 1n; // first auction

    // ── Step 4: Lenders place bids ────────────────────────────────────────
    const bid1Amount = parseUnits("10000", 6); // $10k at 10% APR
    const bid2Amount = parseUnits("10000", 6); // $10k at 12% APR

    await usdc.connect(lender1).approve(auctionAddr, bid1Amount);
    await auction.connect(lender1).placeBid(auctionId, bid1Amount, 1000n); // 10%

    await usdc.connect(lender2).approve(auctionAddr, bid2Amount);
    await auction.connect(lender2).placeBid(auctionId, bid2Amount, 1200n); // 12%

    // ── Step 5: Advance time past auction end ─────────────────────────────
    await time.increase(25 * 3600); // 25 hours

    // ── Step 6: Settle auction → originates loan ─────────────────────────
    const beforeSupplierBalance = await usdc.balanceOf(supplier.address);
    await auction.settleAuction(auctionId);

    // Invoice should now be PLEDGED
    expect((await invoiceNFT.getInvoice(tokenId)).status).to.equal(1); // PLEDGED

    // Supplier should have received first 30% disbursement
    const afterSupplierBalance = await usdc.balanceOf(supplier.address);
    const firstDisburse = (requestedAmount * 30n) / 100n;
    expect(afterSupplierBalance - beforeSupplierBalance).to.equal(firstDisburse);

    // ── Step 7: Oracle confirms goods delivered → 70% disbursed ─────────
    const before2 = await usdc.balanceOf(supplier.address);
    await invoiceNFT.connect(oracle).confirmDelivery(tokenId);
    const loanId = 0n;
    await pool.connect(oracle).releaseOnDelivery(loanId);

    const after2 = await usdc.balanceOf(supplier.address);
    const finalDisburse = (requestedAmount * 70n) / 100n;
    expect(after2 - before2).to.be.closeTo(finalDisburse, parseUnits("1", 6));

    // ── Step 8: Buyer repays ──────────────────────────────────────────────
    const debt = await pool.getOutstandingDebt(loanId);
    expect(debt).to.be.gt(requestedAmount); // debt > principal (includes interest)

    await usdc.connect(buyer).approve(poolAddr, debt);
    await pool.connect(buyer).repay(loanId, debt);

    // Loan should be REPAID, NFT back to supplier
    const loan = await pool.getLoan(loanId);
    expect(loan.status).to.equal(1); // REPAID
    expect(await invoiceNFT.ownerOf(tokenId)).to.equal(supplier.address);
    expect((await invoiceNFT.getInvoice(tokenId)).status).to.equal(2); // SETTLED

    // ── Step 9: Supplier earned CFT rewards ──────────────────────────────
    const cftBalance = await cfToken.balanceOf(supplier.address);
    expect(cftBalance).to.be.gt(0n);

    console.log(`
    === Happy Path Summary ===
    Invoice face value:   $20,000
    Financed amount:      $18,000
    First disbursement:   $${ethers.formatUnits(firstDisburse, 6)}
    Final disbursement:   $${ethers.formatUnits(finalDisburse, 6)}
    Total debt repaid:    $${ethers.formatUnits(debt, 6)}
    CFT rewards earned:   ${ethers.formatUnits(cftBalance, 18)} CFT
    `);
  });

  it("Liquidation: overdue loan gets liquidated, buyer credit tier drops", async () => {
    const { usdc, invoiceNFT, pool, factory, auction, kyb,
            supplier, buyer, lender1, oracle, admin } = await loadFixture(fullDeployFixture);

    const auctionAddr = await auction.getAddress();
    const poolAddr    = await pool.getAddress();

    // Setup liquidator role
    const LIQUIDATOR_ROLE = await pool.LIQUIDATOR_ROLE();
    await pool.grantRole(LIQUIDATOR_ROLE, admin.address);

    const faceValue = parseUnits("10000", 6);
    const dueAt     = BigInt(await time.latest()) + BigInt(5 * 24 * 3600); // only 5 days

    await factory.connect(supplier).proposeInvoice(buyer.address, faceValue, dueAt, ethers.ZeroHash, "");
    await factory.connect(buyer).approveInvoice(0n);

    await auction.connect(supplier).createAuction(0n, parseUnits("8000", 6), 2000n);

    await usdc.connect(lender1).approve(auctionAddr, parseUnits("8000", 6));
    await auction.connect(lender1).placeBid(1n, parseUnits("8000", 6), 2000n);

    await time.increase(25 * 3600);
    await auction.settleAuction(1n);

    // Fast forward past due date + grace period
    await time.increase(10 * 24 * 3600); // 10 days

    const buyerProfileBefore = await kyb.getProfile(buyer.address);
    const tierBefore = buyerProfileBefore.creditTier;

    await pool.connect(admin).liquidate(0n);

    const loan = await pool.getLoan(0n);
    expect(loan.status).to.equal(2); // LIQUIDATED

    const buyerProfileAfter = await kyb.getProfile(buyer.address);
    expect(buyerProfileAfter.creditTier).to.be.lt(tierBefore);
    expect(buyerProfileAfter.totalDefaulted).to.equal(1n);
  });
});
