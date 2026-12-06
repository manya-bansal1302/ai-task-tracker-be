const crypto = require("node:crypto");

const ALGORITHM = "aes-256-gcm";

function getEncryptionKey() {
  const rawKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!rawKey || !/^[a-f0-9]{64}$/i.test(rawKey)) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex characters.",
    );
  }
  return Buffer.from(rawKey, "hex");
}

function encryptToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptToken(value) {
  const [encodedIv, encodedTag, encodedData] = String(value).split(".");
  if (!encodedIv || !encodedTag || !encodedData) {
    throw new Error("Stored Google Calendar token is invalid.");
  }
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    getEncryptionKey(),
    Buffer.from(encodedIv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encodedData, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

module.exports = { encryptToken, decryptToken };
