// Apple Wallet pass (.pkpass) for the emergency wallet card.
//
// A pass is a zip of pass.json, images, a manifest of SHA-1 hashes and a detached PKCS #7
// signature made with a Pass Type ID certificate from an Apple Developer account. iPhones
// refuse unsigned passes, so the "Add to Apple Wallet" button only works once a certificate
// is configured (see docs/APPLE_WALLET.md). Until then the endpoint answers 501.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';

export interface WalletConfig {
  passTypeId: string;   // e.g. pass.health.risingstar.card
  teamId: string;       // 10-character Apple Developer team ID
  p12: Buffer;          // Pass Type ID certificate and private key, exported from Keychain as .p12
  p12Password: string;
  wwdr: Buffer;         // Apple WWDR intermediate certificate (G4), .cer (DER) or PEM
}

/** Read wallet settings from environment variables. Returns null when not set up. */
export function walletConfigFromEnv(env = process.env): WalletConfig | null {
  const { WALLET_PASS_TYPE_ID, WALLET_TEAM_ID, WALLET_P12, WALLET_P12_PASSWORD, WALLET_WWDR } = env;
  if (!WALLET_PASS_TYPE_ID || !WALLET_TEAM_ID || !WALLET_P12 || !WALLET_WWDR) return null;
  return {
    passTypeId: WALLET_PASS_TYPE_ID,
    teamId: WALLET_TEAM_ID,
    p12: fs.readFileSync(WALLET_P12),
    p12Password: WALLET_P12_PASSWORD ?? '',
    wwdr: fs.readFileSync(WALLET_WWDR)
  };
}

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'wallet');
const IMAGES = ['icon.png', 'icon@2x.png', 'icon@3x.png', 'logo.png', 'logo@2x.png'];

export interface CardInfo {
  serial: string;
  link: string;
  name: string;
  birthDate: string | null;
  expiresAt: string;
  allergies: string[];
}

export function buildPassJson(cfg: Pick<WalletConfig, 'passTypeId' | 'teamId'>, card: CardInfo) {
  return {
    formatVersion: 1,
    passTypeIdentifier: cfg.passTypeId,
    teamIdentifier: cfg.teamId,
    serialNumber: card.serial.slice(0, 32),
    organizationName: 'RisingStar',
    description: 'RisingStar emergency health card',
    logoText: 'RisingStar',
    foregroundColor: 'rgb(255, 255, 255)',
    backgroundColor: 'rgb(20, 33, 61)',
    labelColor: 'rgb(240, 140, 130)',
    expirationDate: card.expiresAt,
    sharingProhibited: true,
    generic: {
      primaryFields: [{ key: 'name', label: 'EMERGENCY HEALTH CARD', value: card.name }],
      secondaryFields: card.birthDate ? [{ key: 'dob', label: 'BORN', value: card.birthDate }] : [],
      auxiliaryFields: [
        { key: 'allergies', label: 'ALLERGIES', value: card.allergies.length ? card.allergies.slice(0, 3).join(', ') : 'None recorded' },
        { key: 'valid', label: 'VALID UNTIL', value: card.expiresAt.slice(0, 10) }
      ],
      backFields: [
        { key: 'about', label: 'About this card', value: 'Scan the code to see allergies, medications, conditions and insurance shared by the cardholder through RisingStar.' },
        { key: 'cancel', label: 'Lost your phone?', value: 'Cancel the card in the RisingStar app. The code stops working straight away.' }
      ]
    },
    barcodes: [{ format: 'PKBarcodeFormatQR', message: card.link, messageEncoding: 'iso-8859-1', altText: 'Scan for health summary' }]
  };
}

function signManifest(manifest: Buffer, cfg: WalletConfig): Buffer {
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(cfg.p12.toString('binary'))), cfg.p12Password);
  const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0];
  const keyBag =
    p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0] ??
    p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag]?.[0];
  if (!certBag?.cert || !keyBag?.key) throw new Error('The .p12 file must contain the pass certificate and its private key.');
  const wwdrText = cfg.wwdr.toString('utf8');
  const wwdr = wwdrText.includes('BEGIN CERTIFICATE')
    ? forge.pki.certificateFromPem(wwdrText)
    : forge.pki.certificateFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(cfg.wwdr.toString('binary'))));

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(manifest.toString('binary'));
  p7.addCertificate(certBag.cert);
  p7.addCertificate(wwdr);
  p7.addSigner({
    key: keyBag.key as forge.pki.rsa.PrivateKey,
    certificate: certBag.cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() as unknown as string }
    ]
  });
  p7.sign({ detached: true });
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
}

/** Build a signed .pkpass file. */
export function buildPkpass(cfg: WalletConfig, card: CardInfo): Buffer {
  const files: Record<string, Buffer> = { 'pass.json': Buffer.from(JSON.stringify(buildPassJson(cfg, card))) };
  for (const img of IMAGES) files[img] = fs.readFileSync(path.join(ASSETS, img));
  const manifest = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).map(([n, b]) => [n, crypto.createHash('sha1').update(b).digest('hex')]))));
  files['manifest.json'] = manifest;
  files['signature'] = signManifest(manifest, cfg);
  return zipStore(files);
}

/** Minimal zip writer (stored, no compression), enough for a .pkpass. */
export function zipStore(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32); central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  const count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}
