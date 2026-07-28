// Next.js API Route 용량 제한 확장 (대용량 이미지 수신)
export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

export default async function handler(req, res) {
  // POST 요청만 허용
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: '서버 환경 변수에 GEMINI_API_KEY가 설정되어 있지 않습니다.' });
  }

  try {
    const { image } = req.body;
    if (!image) {
      return res.status(400).json({ error: '이미지 데이터가 전달되지 않았습니다.' });
    }

    // Base64 Prefix 제거 (data:image/jpeg;base64,... 형태 대응)
    const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
    const mimeType = image.match(/data:(.*?);base64/)?.[1] || 'image/jpeg';

    const systemPrompt = `
      당신은 임상 영양사 및 AI 이미지 분석 전문가입니다.
      제공된 음식/급식 사진을 분석하여 다음 항목을 정확히 추출하세요:
      1. 인식된 각 음식 메뉴와 예상 칼로리/영양소(탄수화물, 단백질, 지방).
      2. 총 칼로리 및 총 영양소 합계.
      3. 영양 균형 평점 (1~10점) 및 건강한 식습관을 위한 조언/피드백.

      응답은 반드시 아래 JSON 구조로만 반환해야 합니다:
      {
        "totalCalories": number,
        "macros": {
          "carbs": number, // 그램(g)
          "protein": number, // 그램(g)
          "fat": number // 그램(g)
        },
        "score": number, // 1 ~ 10
        "items": [
          {
            "name": "음식명",
            "portion": "예상 분량 (예: 1공기, 150g 등)",
            "calories": number,
            "carbs": number,
            "protein": number,
            "fat": number
          }
        ],
        "feedback": "영양 평가 및 조언 문장"
      }
    `;

    const payload = {
      contents: [
        {
          role: "user",
          parts: [
            { text: "이 식단/음식 사진을 분석해서 칼로리와 영양소 정보를 JSON으로 제공해 주세요." },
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
        responseMimeType: "application/json"
      }
    };

    // gemini-3.0-flash-lite 모델 적용
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.0-flash-lite:generateContent?key=${apiKey}`;

    let response;
    let attempt = 0;
    const maxRetries = 5;

    while (attempt < maxRetries) {
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload)
        });

        if (response.ok) {
          break;
        }
      } catch (err) {
        // 네트워크 에러 발생 시 계속 재시도
      }

      attempt++;
      if (attempt < maxRetries) {
        const delay = Math.pow(2, attempt - 1) * 1000;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    if (!response || !response.ok) {
      const errorData = await response?.json().catch(() => ({}));
      const detailedMessage = errorData.error?.message || response?.statusText || 'API 호출 실패';
      console.error('Gemini API 오류 상세:', errorData);
      
      return res.status(response?.status || 500).json({ 
        error: `Gemini API 호출 실패 (${response?.status || 500}): ${detailedMessage}` 
      });
    }

    const data = await response.json();
    let resultText = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!resultText) {
      return res.status(500).json({ error: '분석 결과를 생성하지 못했습니다.' });
    }

    // 마크다운 응답 태그 제거 및 정제
    resultText = resultText.replace(/^```json\s*/, '').replace(/```\s*$/, '').trim();

    const parsedData = JSON.parse(resultText);
    return res.status(200).json(parsedData);

  } catch (error) {
    console.error('Server error:', error);
    return res.status(500).json({ error: '서버 내부 오류가 발생했습니다: ' + error.message });
  }
}