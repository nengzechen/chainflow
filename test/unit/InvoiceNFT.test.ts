import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { time } from "@nomicfoundation/hardhat-network-helpers";

describe("InvoiceNFT", () => {
  async function deployFixture() {
    const [admin, supplier, buyer, lendingPool, oracle, stranger] =
      await ethers.getSigners();

    const InvoiceNFT = await ethers.getContractFactory("InvoiceNFT");
    const nft = await InvoiceNFT.deploy(admin.address);

    const MINTER_ROLE = await nft.MINTER_ROLE();
    const LENDER_ROLE = await nft.LENDER_ROLE();
    const ORACLE_ROLE = await nft.ORACLE_ROLE();

    await nft.grantRole(MINTER_ROLE, admin.address);
    await nft.grantRole(LENDER_ROLE, lendingPool.address);
    await nft.grantRole(ORACLE_ROLE, oracle.address);

    const faceValue  = ethers.parseUnits("10000", 6); // $10,000 USDC
    const dueAt      = BigInt(await time.latest()) + BigInt(30 * 24 * 3600);
    const docHash    = ethers.keccak256(ethers.toUtf8Bytes("invoice_doc_001"));

    return { nft, admin, supplier, buyer, lendingPool, oracle, stranger, faceValue, dueAt, docHash };
  }

  async function mintedFixture() {
    const f = await deployFixture();
    const tx = await f.nft.mint(
      f.supplier.address,
      f.buyer.address,
      f.faceValue,
      f.dueAt,
      f.docHash,
      "ipfs://QmTest123"
    );
    const receipt = await tx.wait();
    const tokenId = 0n;
    return { ...f, tokenId };
  }

  // ── Minting ─────────────────────────────────────────────────────────────────

  describe("mint()", () => {
    it("mints to the supplier with correct invoice data", async () => {
      const { nft, supplier, buyer, faceValue, dueAt, docHash } = await loadFixture(mintedFixture);
      const inv = await nft.getInvoice(0n);

      expect(await nft.ownerOf(0n)).to.equal(supplier.address);
      expect(inv.supplier).to.equal(supplier.address);
      expect(inv.buyer).to.equal(buyer.address);
      expect(inv.faceValue).to.equal(faceValue);
      expect(inv.dueAt).to.equal(dueAt);
      expect(inv.documentHash).to.equal(docHash);
      expect(inv.status).to.equal(0); // ISSUED
    });

    it("increments totalSupply", async () => {
      const { nft, supplier, buyer, faceValue, dueAt, docHash } = await loadFixture(deployFixture);
      expect(await nft.totalSupply()).to.equal(0n);
      await nft.mint(supplier.address, buyer.address, faceValue, dueAt, docHash, "");
      expect(await nft.totalSupply()).to.equal(1n);
    });

    it("reverts with zero face value", async () => {
      const { nft, supplier, buyer, dueAt, docHash } = await loadFixture(deployFixture);
      await expect(
        nft.mint(supplier.address, buyer.address, 0n, dueAt, docHash, "")
      ).to.be.revertedWithCustomError(nft, "ZeroFaceValue");
    });

    it("reverts when due date is in the past", async () => {
      const { nft, supplier, buyer, faceValue, docHash } = await loadFixture(deployFixture);
      await expect(
        nft.mint(supplier.address, buyer.address, faceValue, 1n, docHash, "")
      ).to.be.revertedWithCustomError(nft, "InvalidDueDate");
    });

    it("reverts if called without MINTER_ROLE", async () => {
      const { nft, supplier, buyer, faceValue, dueAt, docHash, stranger } = await loadFixture(deployFixture);
      await expect(
        nft.connect(stranger).mint(supplier.address, buyer.address, faceValue, dueAt, docHash, "")
      ).to.be.reverted;
    });
  });

  // ── Pledge ───────────────────────────────────────────────────────────────────

  describe("pledge()", () => {
    it("transfers NFT to lendingPool and updates status", async () => {
      const { nft, lendingPool, tokenId, faceValue } = await loadFixture(mintedFixture);

      await nft.connect(lendingPool).pledge(tokenId, lendingPool.address, faceValue / 2n);

      expect(await nft.ownerOf(tokenId)).to.equal(lendingPool.address);
      const inv = await nft.getInvoice(tokenId);
      expect(inv.status).to.equal(1); // PLEDGED
      expect(inv.financedAmount).to.equal(faceValue / 2n);
    });

    it("reverts if already pledged", async () => {
      const { nft, lendingPool, tokenId, faceValue } = await loadFixture(mintedFixture);
      await nft.connect(lendingPool).pledge(tokenId, lendingPool.address, faceValue);
      await expect(
        nft.connect(lendingPool).pledge(tokenId, lendingPool.address, faceValue)
      ).to.be.revertedWithCustomError(nft, "InvalidStatus");
    });
  });

  // ── Transfer guard ───────────────────────────────────────────────────────────

  describe("Transfer lock", () => {
    it("blocks transfer while PLEDGED by non-lender", async () => {
      const { nft, lendingPool, supplier, stranger, tokenId, faceValue } =
        await loadFixture(mintedFixture);

      await nft.connect(lendingPool).pledge(tokenId, lendingPool.address, faceValue);

      await expect(
        nft.connect(lendingPool).transferFrom(lendingPool.address, stranger.address, tokenId)
      ).to.be.revertedWithCustomError(nft, "TransferLockedWhilePledged");
    });
  });

  // ── Settle / Default ────────────────────────────────────────────────────────

  describe("settle()", () => {
    it("marks SETTLED and returns NFT to supplier", async () => {
      const { nft, lendingPool, supplier, tokenId, faceValue } = await loadFixture(mintedFixture);
      await nft.connect(lendingPool).pledge(tokenId, lendingPool.address, faceValue);
      await nft.connect(lendingPool).settle(tokenId, supplier.address);

      expect(await nft.ownerOf(tokenId)).to.equal(supplier.address);
      expect((await nft.getInvoice(tokenId)).status).to.equal(2); // SETTLED
    });
  });

  describe("markDefault()", () => {
    it("marks DEFAULTED", async () => {
      const { nft, lendingPool, tokenId, faceValue } = await loadFixture(mintedFixture);
      await nft.connect(lendingPool).pledge(tokenId, lendingPool.address, faceValue);
      await nft.connect(lendingPool).markDefault(tokenId);

      expect((await nft.getInvoice(tokenId)).status).to.equal(3); // DEFAULTED
    });
  });

  // ── Delivery oracle ──────────────────────────────────────────────────────────

  describe("confirmDelivery()", () => {
    it("sets goodsDelivered", async () => {
      const { nft, oracle, tokenId } = await loadFixture(mintedFixture);
      await nft.connect(oracle).confirmDelivery(tokenId);
      expect((await nft.getInvoice(tokenId)).goodsDelivered).to.be.true;
    });
  });
});
