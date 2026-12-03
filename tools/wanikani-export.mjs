/* WaniKani export for Claude: level + kanji at Guru or higher, read-only.
   Runs in the "WaniKani export" GitHub Action, started on request.
   The result is never written in plain text: it is encrypted with the public key passed in
   by whoever started the run (RSA-OAEP wraps a one-time AES-256-GCM key), so only the holder
   of the matching private key can read it; the workflow prints that encrypted blob in the log.
   The token stays in GitHub secrets.

   Usage: WANIKANI_TOKEN=… WK_PUBKEY=<base64 SPKI DER> node tools/wanikani-export.mjs out.enc.json */
import {writeFileSync} from "node:fs";
import {createPublicKey, publicEncrypt, randomBytes, createCipheriv, constants} from "node:crypto";
import {fetchWaniKani, fetchKnownKanji} from "../functions/study.js";

const token = process.env.WANIKANI_TOKEN;
const pub = (process.env.WK_PUBKEY || "").trim();
const out = process.argv[2] || "wanikani.enc.json";
if (!token) { console.error("WANIKANI_TOKEN is not set."); process.exit(1); }
if (!/^[A-Za-z0-9+/=]{200,2000}$/.test(pub)) { console.error("pubkey must be a base64 SPKI public key."); process.exit(1); }

let key;
try { key = createPublicKey({key: Buffer.from(pub, "base64"), format: "der", type: "spki"}); }
catch (_) { console.error("pubkey is not a valid public key."); process.exit(1); }
if (key.asymmetricKeyType !== "rsa") { console.error("pubkey must be an RSA key."); process.exit(1); }

const wk = await fetchWaniKani(token);
const known = await fetchKnownKanji(token, wk.level);
const data = JSON.stringify({at: new Date().toISOString(), level: wk.level, vacation: wk.vacation, known, knownCount: [...known].length});

const aes = randomBytes(32), iv = randomBytes(12);
const c = createCipheriv("aes-256-gcm", aes, iv);
const body = Buffer.concat([c.update(data, "utf8"), c.final()]);
const wrapped = publicEncrypt({key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256"}, aes);
writeFileSync(out, JSON.stringify({v: 1, key: wrapped.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: body.toString("base64")}));
console.log("Encrypted export written.");
