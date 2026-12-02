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
      model = 'gemini-4-hydrogen',
    } = req.body || {};

    // Accetta sia un semplice { prompt } sia la struttura completa { contents } di Gemini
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

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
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

    if (!response.ok) {
      return res.status(response.status).json({
        error: data.error?.message || 'Errore nella chiamata a Gemini',
        details: data,
      });
    }

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return res.status(200).json({ text, raw: data });
  } catch (error) {
    console.error('Errore serverless Gemini:', error);
    return res.status(500).json({ error: 'Errore interno del server.' });
  }
}
