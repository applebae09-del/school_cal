export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const { imageBase64 } = req.body;

    if (!imageBase64) {
        return res.status(400).json({ error: '이미지 데이터가 필요합니다.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return res.status(500).json({ error: '서버 환경 변수에 GEMINI_API_KEY가 설정되지 않았습니다.' });
    }

    try {
        // Extract base64 header and data
        const matches = imageBase64.match(/^data:(.+);base64,(.+)$/);
        let mimeType = 'image/jpeg';
        let base64Data = imageBase64;

        if (matches) {
            mimeType = matches[1];
            base64Data = matches[2];
        }

        const systemPrompt = `
You are a professional dietitian and food analysis AI. 
Analyze the provided image (school lunch or meal photo) and estimate the calories and nutrients.
Always respond in JSON matching the specified JSON Schema. All string fields must be in Korean.
`;

        const userPrompt = "이 식단/음식 사진을 분석해서 총 칼로리, 탄단지 비율, 세부 메뉴 항목별 칼로리, 그리고 영양 조언을 제공해줘.";

        const payload = {
            contents: [
                {
                    role: "user",
                    parts: [
                        { text: userPrompt },
                        {
                            inlineData: {
                                mimeType: mimeType,
                                data: base64Data
                            }
                        }
                    ]
                }
            ],
            systemInstruction: {
                parts: [{ text: systemPrompt }]
            },
            generationConfig: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: "OBJECT",
                    properties: {
                        mealName: { type: "STRING", description: "식단의 대표 이름 (예: 한식 급식 세트)" },
                        summary: { type: "STRING", description: "식단에 대한 한 줄 요약" },
                        totalCalories: { type: "NUMBER", description: "총 추정 칼로리 (kcal)" },
                        carbsGrams: { type: "NUMBER", description: "탄수화물 함량(g)" },
                        proteinGrams: { type: "NUMBER", description: "단백질 함량(g)" },
                        fatGrams: { type: "NUMBER", description: "지방 함량(g)" },
                        items: {
                            type: "ARRAY",
                            description: "사진에서 식별된 각 음식 항목",
                            items: {
                                type: "OBJECT",
                                properties: {
                                    name: { type: "STRING", description: "음식 이름" },
                                    portion: { type: "STRING", description: "추정 분량 (예: 1공기, 100g)" },
                                    calories: { type: "NUMBER", description: "해당 항목 칼로리 (kcal)" }
                                },
                                required: ["name", "calories"]
                            }
                        },
                        advice: { type: "STRING", description: "이 식단에 대한 영양학적 조언 한 문장" }
                    },
                    required: ["mealName", "totalCalories", "carbsGrams", "proteinGrams", "fatGrams", "items", "advice"]
                }
            }
        };

        // Exponential Backoff Retry Logic for Gemini API
        let response = null;
        let retries = 0;
        const maxRetries = 5;
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;

        while (retries < maxRetries) {
            try {
                response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (response.ok) break;
            } catch (e) {
                // Ignore and retry
            }

            retries++;
            if (retries < maxRetries) {
                const delay = Math.pow(2, retries - 1) * 1000;
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }

        if (!response || !response.ok) {
            const errorText = await response?.text();
            throw new Error(`Gemini API 호출 실패: ${errorText || '응답 없음'}`);
        }

        const result = await response.json();
        const jsonText = result.candidates?.[0]?.content?.parts?.[0]?.text;

        if (!jsonText) {
            throw new Error('Gemini API로부터 올바른 응답을 받지 못했습니다.');
        }

        const parsedData = JSON.parse(jsonText);
        return res.status(200).json(parsedData);

    } catch (error) {
        console.error('API Error:', error);
        return res.status(500).json({ error: error.message || '서버 내부 오류가 발생했습니다.' });
    }
}