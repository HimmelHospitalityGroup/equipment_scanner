// The Cloudflare service may be unavailable. Run the English LSTM model
// locally in that case. Only the scanner's existing endpoint receives photos.
async function readPlateLocally(image) {
  const assets = new URL('ocr/', document.baseURI);
  let worker;
  let expired = false;
  let timer;
  const run = async () => {
    await image.decode();
    if (expired) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(2000 / Math.max(image.naturalWidth, image.naturalHeight), 1.4);
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    worker = await Tesseract.createWorker('eng', 1, {
      workerPath: new URL('worker.min.js', assets).href,
      corePath: new URL('tesseract-core-lstm.wasm.js', assets).href,
      langPath: assets.href,
      workerBlobURL: false,
      cacheMethod: 'none'
    });
    if (expired) return worker.terminate();
    const { data } = await worker.recognize(canvas);
    if (data.confidence < 35 || !data.text.trim()) throw new Error('Unreadable plate');
    return parseNameplate(data.text);
  };
  try {
    return await Promise.race([run(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Reading timed out')), 45000);
    })]);
  } finally {
    clearTimeout(timer);
    expired = true;
    if (worker) await worker.terminate();
  }
}

function parseNameplate(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const labels = /\b(manufacturer|mfr|brand|make|model|mod|m\s*\/\s*n|serial|ser|s\s*\/\s*n|install(?:ation|ed)?\s*(?:year|date)?|description|equipment type)\b\.?\s*(?:(?:no\.?|number)\b)?\s*[#:.=\-]*\s*/gi;
  const result = {};
  const notes = [];
  for (const line of lines) {
    const matches = Array.from(line.matchAll(labels));
    if (!matches.length) {
      notes.push(line);
      continue;
    }
    for (const [index, match] of matches.entries()) {
      const label = match[1].toLowerCase();
      const value = line.slice(match.index + match[0].length, matches[index + 1]?.index).trim();
      if (!value) continue;
      if (/^install/.test(label)) result.installYear = value.match(/\b(?:19|20)\d{2}\b/)?.[0];
      else if (/^(manufacturer|mfr|brand|make)/.test(label)) result.manufacturer = value;
      else if (/^m/.test(label)) result.model = value;
      else if (/^s/.test(label)) result.serial = value;
      else if (label === 'equipment type') result.equipmentType = value;
      else result.description = value;
    }
  }
  result.notes = notes.join(', ');
  if (!Object.values(result).some(Boolean)) throw new Error('No readable fields');
  return result;
}
