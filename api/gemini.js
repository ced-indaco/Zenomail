export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Metodo non consentito. Usa POST.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY non configurata su Vercel.' });
  }

  try {
    const {
      prompt,
      contents,
      systemInstruction,
      generationConfig,
      model = 'gemini-3.8-flash',
      fallbackModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
    } = req.body || {};

    const formattedContents =
      contents || (prompt ? [{ role: 'user', parts: [{ text: prompt }] }] : null);

    if (!formattedContents) {
      return res.status(400).json({ error: 'Manca il campo "prompt" o "contents".' });
    }

    const payload = {
      contents: formattedContents,
      ...(systemInstruction && {
        systemInstruction:
          typeof systemInstruction === 'string'
            ? { parts: [{ text: systemInstruction }] }
            : systemInstruction,
      }),
      ...(generationConfig && { generationConfig }),
    };

    const modelsToTry = [model, ...(Array.isArray(fallbackModels) ? fallbackModels : [])].filter(
      Boolean
    );

    let lastResponse = null;
    let lastData = null;

    for (const currentModel of modelsToTry) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(payload),
        }
      );

      const data = await response.json();
      lastResponse = response;
      lastData = data;

      if (response.ok) {
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return res.status(200).json({ text, modelUsed: currentModel, raw: data });
      }

      const message = (data.error?.message || '').toLowerCase();
      const isTemporaryOverload =
        response.status === 429 ||
        response.status === 503 ||
        message.includes('high demand') ||
        message.includes('overloaded') ||
        message.includes('try again later') ||
        message.includes('not found');

      if (!isTemporaryOverload) {
        break;
      }
    }

    return res.status(lastResponse?.status || 500).json({
      error: lastData?.error?.message || 'Errore nella chiamata a Gemini',
      details: lastData,
    });
  } catch (error) {
    console.error('Errore serverless Gemini:', error);
    return res.status(500).json({ error: 'Errore interno del server.' });
  }
}
