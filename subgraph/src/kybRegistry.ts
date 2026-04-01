import { BigInt } from "@graphprotocol/graph-ts";
import {
  EntityVerified,
  EntityRevoked,
  CreditTierUpdated,
  DefaultRecorded,
} from "../generated/KYBRegistry/KYBRegistry";
import { Entity } from "../generated/schema";

export function handleEntityVerified(event: EntityVerified): void {
  const id = event.params.entity.toHexString();
  let ent  = Entity.load(id);
  if (!ent) ent = new Entity(id);

  ent.address       = event.params.entity;
  ent.name          = "";  // populated via contract call or backend
  ent.jurisdiction  = "";
  ent.creditTier    = event.params.creditTier;
  ent.creditLimit   = BigInt.fromI32(0);
  ent.verifiedAt    = event.block.timestamp;
  ent.expiresAt     = BigInt.fromI32(0);
  ent.active        = true;
  ent.totalDefaulted = BigInt.fromI32(0);
  ent.save();
}

export function handleEntityRevoked(event: EntityRevoked): void {
  const ent = Entity.load(event.params.entity.toHexString());
  if (!ent) return;
  ent.active = false;
  ent.save();
}

export function handleCreditTierUpdated(event: CreditTierUpdated): void {
  const ent = Entity.load(event.params.entity.toHexString());
  if (!ent) return;
  ent.creditTier = event.params.newTier;
  ent.save();
}

export function handleDefaultRecorded(event: DefaultRecorded): void {
  const ent = Entity.load(event.params.entity.toHexString());
  if (!ent) return;
  ent.totalDefaulted = event.params.count;
  ent.save();
}
