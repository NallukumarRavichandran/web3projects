import { ethers } from "ethers";

// secp256k1 curve order N
const SECP256K1_N = BigInt(
  "0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141"
);

export interface StealthMetaKeys {
  spendingPrivateKey: string;
  viewingPrivateKey: string;
  spendingPublicKey: string;
  viewingPublicKey: string;
  metaAddress: string; // "st:eth:0x<spendPub><viewPub>"
}

export interface StealthPayment {
  stealthAddress: string;
  ephemeralPublicKey: string;
  ephemeralPrivateKey: string;
  viewTag: string;
}

/**
 * Generates a fresh ERC-5564-style stealth meta-address (spending + viewing keypairs).
 */
export function generateStealthMetaKeys(): StealthMetaKeys {
  const spendWallet = ethers.Wallet.createRandom();
  const viewWallet = ethers.Wallet.createRandom();

  const spendingPublicKey = ethers.SigningKey.computePublicKey(
    spendWallet.privateKey,
    true
  );
  const viewingPublicKey = ethers.SigningKey.computePublicKey(
    viewWallet.privateKey,
    true
  );

  const metaAddress = `st:eth:0x${spendingPublicKey.slice(2)}${viewingPublicKey.slice(2)}`;

  return {
    spendingPrivateKey: spendWallet.privateKey,
    viewingPrivateKey: viewWallet.privateKey,
    spendingPublicKey,
    viewingPublicKey,
    metaAddress,
  };
}

/**
 * Sender calls this using the recipient's public stealth meta-keys to derive
 * a brand-new, one-time stealth Ethereum address that cannot be linked on-chain
 * to the recipient's identity.
 */
export function deriveStealthAddress(
  spendingPublicKey: string,
  viewingPublicKey: string
): StealthPayment {
  const ephemeral = ethers.Wallet.createRandom();
  const ephemeralSigningKey = new ethers.SigningKey(ephemeral.privateKey);
  const ephemeralPublicKey = ethers.SigningKey.computePublicKey(
    ephemeral.privateKey,
    true
  );

  // ECDH shared secret: r * P_view
  const sharedSecret = ephemeralSigningKey.computeSharedSecret(viewingPublicKey);
  const hashedSecretHex = ethers.keccak256(sharedSecret);
  const viewTag = hashedSecretHex.slice(0, 4); // 0x + first byte

  // Scalar s_h mod N -> point s_h * G
  const scalar = (BigInt(hashedSecretHex) % (SECP256K1_N - 1n)) + 1n;
  const scalarHex = ethers.zeroPadValue(ethers.toBeHex(scalar), 32);
  const scalarPoint = ethers.SigningKey.computePublicKey(scalarHex, true);

  // P_stealth = P_spend + s_h * G
  const stealthPubKey = ethers.SigningKey.addPoints(
    spendingPublicKey,
    scalarPoint,
    false
  );
  const stealthAddress = ethers.computeAddress(stealthPubKey);

  return {
    stealthAddress,
    ephemeralPublicKey,
    ephemeralPrivateKey: ephemeral.privateKey,
    viewTag,
  };
}

/**
 * Recipient uses their viewing + spending private keys and the published ephemeral
 * public key to recover the private key controlling `stealthAddress`.
 */
export function recoverStealthPrivateKey(
  spendingPrivateKey: string,
  viewingPrivateKey: string,
  ephemeralPublicKey: string
): { stealthAddress: string; stealthPrivateKey: string; viewTag: string } {
  const viewingKey = new ethers.SigningKey(viewingPrivateKey);
  const sharedSecret = viewingKey.computeSharedSecret(ephemeralPublicKey);
  const hashedSecretHex = ethers.keccak256(sharedSecret);
  const viewTag = hashedSecretHex.slice(0, 4);

  const scalar = (BigInt(hashedSecretHex) % (SECP256K1_N - 1n)) + 1n;
  const spendScalar = BigInt(spendingPrivateKey);
  const stealthScalar = (spendScalar + scalar) % SECP256K1_N;
  const stealthPrivateKey = ethers.zeroPadValue(
    ethers.toBeHex(stealthScalar),
    32
  );
  const stealthAddress = new ethers.Wallet(stealthPrivateKey).address;

  return { stealthAddress, stealthPrivateKey, viewTag };
}
