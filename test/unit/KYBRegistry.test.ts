import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { time } from "@nomicfoundation/hardhat-network-helpers";

describe("KYBRegistry", () => {
  async function deployFixture() {
    const [admin, verifier, revoker, company1, company2, stranger] = await ethers.getSigners();

    const KYBRegistry = await ethers.getContractFactory("KYBRegistry");
    const registry = await KYBRegistry.deploy(admin.address);

    const VERIFIER_ROLE = await registry.VERIFIER_ROLE();
    const REVOKER_ROLE  = await registry.REVOKER_ROLE();
    await registry.grantRole(VERIFIER_ROLE, verifier.address);
    await registry.grantRole(REVOKER_ROLE, revoker.address);

    return { registry, admin, verifier, revoker, company1, company2, stranger };
  }

  describe("verify()", () => {
    it("issues SBT and records correct profile", async () => {
      const { registry, verifier, company1 } = await loadFixture(deployFixture);

      await registry.connect(verifier).verify(company1.address, "ACME Corp", "US", 3, 365);

      expect(await registry.isVerified(company1.address)).to.be.true;

      const profile = await registry.getProfile(company1.address);
      expect(profile.name).to.equal("ACME Corp");
      expect(profile.jurisdiction).to.equal("US");
      expect(profile.creditTier).to.equal(3);
      expect(profile.active).to.be.true;
    });

    it("reverts if already verified", async () => {
      const { registry, verifier, company1 } = await loadFixture(deployFixture);
      await registry.connect(verifier).verify(company1.address, "ACME", "US", 2, 365);
      await expect(
        registry.connect(verifier).verify(company1.address, "ACME", "US", 2, 365)
      ).to.be.revertedWithCustomError(registry, "AlreadyVerified");
    });

    it("is soulbound — transfer reverts", async () => {
      const { registry, verifier, company1, company2 } = await loadFixture(deployFixture);
      await registry.connect(verifier).verify(company1.address, "ACME", "US", 2, 365);

      await expect(
        registry.connect(company1).transferFrom(company1.address, company2.address, 1n)
      ).to.be.revertedWithCustomError(registry, "SoulboundTransferForbidden");
    });
  });

  describe("revoke()", () => {
    it("marks entity inactive", async () => {
      const { registry, verifier, revoker, company1 } = await loadFixture(deployFixture);
      await registry.connect(verifier).verify(company1.address, "ACME", "US", 2, 365);
      await registry.connect(revoker).revoke(company1.address, "Fraud detected");
      expect(await registry.isVerified(company1.address)).to.be.false;
    });
  });

  describe("KYB expiry", () => {
    it("returns false after expiry", async () => {
      const { registry, verifier, company1 } = await loadFixture(deployFixture);
      await registry.connect(verifier).verify(company1.address, "ACME", "US", 2, 1); // 1 day validity
      expect(await registry.isVerified(company1.address)).to.be.true;
      await time.increase(2 * 24 * 3600); // advance 2 days
      expect(await registry.isVerified(company1.address)).to.be.false;
    });
  });

  describe("recordDefault()", () => {
    it("decrements credit tier", async () => {
      const { registry, verifier, revoker, company1 } = await loadFixture(deployFixture);
      await registry.connect(verifier).verify(company1.address, "ACME", "US", 3, 365);

      await registry.connect(revoker).recordDefault(company1.address);
      const profile = await registry.getProfile(company1.address);
      expect(profile.creditTier).to.equal(2);
      expect(profile.totalDefaulted).to.equal(1n);
    });

    it("does not go below tier 1", async () => {
      const { registry, verifier, revoker, company1 } = await loadFixture(deployFixture);
      await registry.connect(verifier).verify(company1.address, "ACME", "US", 1, 365);
      await registry.connect(revoker).recordDefault(company1.address);
      expect((await registry.getProfile(company1.address)).creditTier).to.equal(1);
    });
  });
});
