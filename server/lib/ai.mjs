// Optional OpenAI image-edit hook. Returns the input buffer unchanged when
// no API key is configured or the call fails. The Express handler logs and
// continues with the local pipeline so the app stays usable offline.
//
// Set OPENAI_API_KEY in .env to enable.

const ENDPOINT = 'https://api.openai.com/v1/images/edits';
const MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';

export async function aiTransform(srcBuf, variant) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return srcBuf;

  const prompt = composeAiPrompt(variant);
  if (!prompt) return srcBuf;

  const form = new FormData();
  const blob = new Blob([srcBuf], { type: 'image/png' });
  form.append('image', blob, 'input.png');
  form.append('model', MODEL);
  form.append('prompt', prompt);
  form.append('size', '1024x1024');
  form.append('background', 'transparent');

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`OpenAI ${res.status}: ${t.slice(0, 200)}`);
  }
  const data = await res.json();
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) return srcBuf;
  return Buffer.from(b64, 'base64');
}

function composeAiPrompt(variant) {
  const parts = [];
  if (variant.prompt) parts.push(variant.prompt);
  if (variant.expression) parts.push(`Expression: ${variant.expression}.`);
  if (variant.text) parts.push(`Caption text: "${variant.text}".`);
  parts.push('Output a centered subject on transparent background suitable for die-cut sticker.');
  return parts.join(' ');
}
