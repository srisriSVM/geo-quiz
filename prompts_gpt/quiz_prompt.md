You are creating **Geo Bee preparation quiz data for kids**.
Each `questions[i]` must have:
- `id` (string, unique)
- `type` (one of: `"multiple-choice"`, `"true-false"`, `"short-answer"`)
- `prompt` (string)
- `correctAnswer` (string for multiple-choice/short-answer, boolean for true-false)
- `hint` (string)
- `explanation` (string)

For `multiple-choice`, include:
- `options` (array of 4 strings)
- `correctAnswer` must exactly match one of the options

## Critical format rules (must follow)
1. Output **ONLY raw JSON**. No markdown, no code fences, no commentary.
2. JSON must be valid and directly parseable.
4. Keep language kid-friendly, clear, and quiz-ready.
5. Avoid ambiguous prompts; each question should have one clear answer.
6. Do not invent random trivia not reasonably supported by study material or widely known geography basics.

## Content rules for Geo Bee quality
1. Focus on map-based and memory-worthy geography facts:
- countries, capitals, rivers, mountains, deserts, straits, seas, regions
- population/economy superlatives (most populous, largest area, major producer)
- historical anchors that help memory 
- cultural/religion regional patterns at a high educational level

4. Difficulty progression:
- first 40% easy
- next 40% medium
- final 20% hard

5. Include at least:
- capital-city questions
- river/mountain/desert physical geography questions
- country superlative/economy/population questions
- history/culture anchor questions

## Scope discipline
- Generate for **one scope only** per file.
- If scope is `Africa`, do not add unrelated continent questions.
- You may include cross-border facts only when they belong to the scope (example: Serengeti migration between Kenya and Tanzania).

Now generate the final JSON import text in this format.

{
  "title": "Earthquake (Quick Test)",
  "description": "A tiny quiz file to test importing from a .txt file.",
  "questions": [
    {
      "id": "eq-q1",
      "type": "multiple-choice",
      "prompt": "The picture beside is what kind of earthquake?",
      "options": [
        "Volcanic Earthquake",
        "Tectonic earthquake",
        "Ruin Earthquake",
        "All are correct"
      ],
      "correctAnswer": "Volcanic Earthquake",
      "hint": "Think about lava and volcanoes.",
      "explanation": "Volcanic earthquakes happen due to movement of magma in/near a volcano."
    },
    {
      "id": "eq-q2",
      "type": "true-false",
      "prompt": "A stronger earthquake always causes more damage than a weaker one.",
      "correctAnswer": false,
      "hint": "Damage also depends on where it happens and building strength.",
      "explanation": "Damage depends on distance, depth, soil, and building design—not only magnitude."
    },
    {
      "id": "eq-q3",
      "type": "short-answer",
      "prompt": "What should you do during an earthquake? (One word)",
      "correctAnswer": "duck",
      "hint": "Duck, Cover, Hold.",
      "explanation": "A common safety action is to duck (drop) down, cover, and hold on."
    }
  ]
}

