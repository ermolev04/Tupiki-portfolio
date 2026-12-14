export function parsePoiPhoto(value) {
  if (typeof value !== 'string' || !value) return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([a-zA-Z0-9+/=\r\n]+)$/.exec(value);
  const encoded = match ? match[2] : value;
  if (!/^[a-zA-Z0-9+/=\r\n]+$/.test(encoded) || encoded.length > 12_000_000) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 12 || bytes.length > 8_000_000) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, type: 'image/jpeg' };
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { bytes, type: 'image/png' };
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return { bytes, type: 'image/webp' };
  return null;
}
