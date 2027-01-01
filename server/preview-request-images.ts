import sharp from "sharp";

const side = 128;

export async function qualificationImage(pixels: Buffer): Promise<string> {
  if (pixels.length !== side * side * 2) throw new Error("선택 자격 사진 크기가 다릅니다.");
  // Android 통합 검수본의 RGB_565 원시 버퍼를 브라우저용 PNG로 변환한다.
  const rgb = Buffer.alloc(side * side * 3);
  for (let i = 0; i < side * side; i++) {
    const color = pixels.readUInt16LE(i * 2);
    rgb[i * 3] = Math.round((color >> 11) * 255 / 31);
    rgb[i * 3 + 1] = Math.round(((color >> 5) & 63) * 255 / 63);
    rgb[i * 3 + 2] = Math.round((color & 31) * 255 / 31);
  }
  const png = await sharp(rgb, {raw: {width: side, height: side, channels: 3}}).png().toBuffer();
  return "data:image/png;base64," + png.toString("base64");
}

export async function supportImage(input: unknown) {
  const invalid = {image: "", invalidPhoto: true};
  if (input == null) return {image: "", invalidPhoto: false};
  if (!Buffer.isBuffer(input) || input.length < 4 || input.length > 96 * 1024
    || input.readUInt16BE() !== 0xffd8 || input.readUInt16BE(input.length - 2) !== 0xffd9) return invalid;
  try {
    const source = sharp(input, {limitInputPixels: 768 * 768, failOn: "warning"});
    const meta = await source.metadata();
    if (meta.format !== "jpeg" || !meta.width || !meta.height || meta.width > 768 || meta.height > 768
      || (meta.pages ?? 1) !== 1) return invalid;
    const jpeg = await source.rotate().jpeg({quality: 82}).toBuffer();
    if (jpeg.length > 380 * 1024) return invalid;
    return {image: "data:image/jpeg;base64," + jpeg.toString("base64"), invalidPhoto: false};
  } catch {
    return invalid;
  }
}
