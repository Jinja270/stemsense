import type { DocumentAnalysisResponse } from "@/types/stemsense";

export { buildSemanticTree, getBlockHeadline, type SemanticTreeRow } from "@/lib/readingOrder";

export const SAMPLE_DOCUMENT: DocumentAnalysisResponse = {
  session_id: "demo-ncert-p175",
  filename: "NCERT Class 10 Science · Ch 11 Electricity (Page 175)",
  page_count: 1,
  processing_ms: 0,
  warnings: [],
  pages: [
    {
      page_number: 1,
      width_px: 2400,
      height_px: 3270,
      clean_page_image_path: "/demo/jesc111_p5_clean.png",
      clean_page_url: "/demo/jesc111_p5_clean.png",
      crops: [],
      blocks: [
        {
          block_id: "p1_b01_heading",
          page_number: 1,
          order_index: 0,
          block_type: "text",
          source_crop: {
            region_id: "p1_r01_heading",
            page_number: 1,
            block_type: "text",
            bbox: { x1: 220, y1: 1120, x2: 1120, y2: 1210 },
            image_path: "",
            image_width: 900,
            image_height: 90,
            caption_text: null,
            image_base64: null,
            crop_url: null,
            order_index: 0,
          },
          text_en: "11.4 OHM'S LAW",
          text_hi: "11.4 ओम का नियम",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
        {
          block_id: "p1_b02_intro",
          page_number: 1,
          order_index: 1,
          block_type: "text",
          source_crop: {
            region_id: "p1_r02_intro",
            page_number: 1,
            block_type: "text",
            bbox: { x1: 220, y1: 1225, x2: 2150, y2: 1385 },
            image_path: "",
            image_width: 1930,
            image_height: 160,
            caption_text: null,
            image_base64: null,
            crop_url: null,
            order_index: 1,
          },
          text_en:
            "Is there a relationship between the potential difference across a conductor and the current through it? Let us explore with an Activity.",
          text_hi:
            "क्या किसी चालक के सिरों के बीच विभवांतर और उसमें प्रवाहित विद्युत धारा के बीच कोई संबंध है? आइए एक क्रियाकलाप से इसकी जाँच करें।",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
        {
          block_id: "p1_b03_activity",
          page_number: 1,
          order_index: 2,
          block_type: "text",
          source_crop: {
            region_id: "p1_r03_activity",
            page_number: 1,
            block_type: "text",
            bbox: { x1: 240, y1: 1420, x2: 1180, y2: 2230 },
            image_path: "",
            image_width: 940,
            image_height: 810,
            caption_text: "Activity 11.1",
            image_base64: null,
            crop_url: null,
            order_index: 2,
          },
          text_en:
            "Activity 11.1\nSet up a circuit as shown in Fig. 11.2, consisting of a nichrome wire XY of length, say 0.5 m, an ammeter, a voltmeter and four cells of 1.5 V each. (Nichrome is an alloy of nickel, chromium, manganese, and iron metals.) First use only one cell as the source in the circuit. Note the reading in the ammeter I, for the current and reading of the voltmeter V for the potential difference across the nichrome wire XY in the circuit. Tabulate them in the Table given.",
          text_hi:
            "क्रियाकलाप 11.1\nचित्र 11.2 में दिखाए अनुसार एक परिपथ तैयार कीजिए, जिसमें लगभग 0.5 m लंबाई का नाइक्रोम तार XY, एक ऐमीटर, एक वोल्टमीटर तथा 1.5 V के चार सेल हों। पहले परिपथ में स्रोत के रूप में केवल एक सेल का उपयोग कीजिए। ऐमीटर में धारा I तथा वोल्टमीटर में तार XY के सिरों के बीच विभवांतर V का पाठ्यांक नोट कीजिए। इन्हें दी गई तालिका में लिखिए।",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
        {
          block_id: "p1_b04_fig11_2",
          page_number: 1,
          order_index: 3,
          block_type: "diagram",
          source_crop: {
            region_id: "p1_r04_fig11_2",
            page_number: 1,
            block_type: "diagram",
            bbox: { x1: 1200, y1: 1500, x2: 2206, y2: 2217 },
            image_path: "/demo/jesc111_p5_fig11_2.png",
            image_width: 1006,
            image_height: 717,
            caption_text: "Figure 11.2 Electric circuit for studying Ohm's law",
            image_base64: null,
            crop_url: "/demo/jesc111_p5_fig11_2.png",
            order_index: 3,
          },
          text_en: null,
          text_hi: null,
          diagram: {
            diagram_type: "circuit",
            title: "Figure 11.2 — Electric circuit for studying Ohm's law",
            components: [
              { id: "B", type: "battery", label: "Four cells in series", value: "4 × 1.5 V" },
              { id: "K", type: "switch", label: "Plug key (K)", value: null },
              { id: "A", type: "ammeter", label: "Ammeter (A) in series", value: "+ to −" },
              { id: "R", type: "resistor", label: "Nichrome wire (XY)", value: "0.5 m" },
              { id: "V", type: "voltmeter", label: "Voltmeter (V) in parallel across XY", value: "+ to −" },
            ],
            nodes: [
              {
                id: "X",
                label: "Node X (left terminal)",
                role: "Junction",
                description: "Connects the ammeter negative terminal to the nichrome wire and voltmeter positive terminal.",
              },
              {
                id: "Y",
                label: "Node Y (right terminal)",
                role: "Junction",
                description: "Connects the nichrome wire and voltmeter negative terminal back toward the battery and plug key.",
              },
            ],
            connections: [
              { source: "B (+)", target: "K", label: "wire" },
              { source: "K", target: "A (+)", label: "series" },
              { source: "A (−)", target: "X", label: "current I enters XY" },
              { source: "X", target: "R (XY)", label: "nichrome wire" },
              { source: "R (XY)", target: "Y", label: "series branch" },
              { source: "X", target: "V (+)", label: "parallel across XY" },
              { source: "V (−)", target: "Y", label: "parallel return" },
              { source: "Y", target: "B (−)", label: "closes circuit loop" },
            ],
            edges: [],
            axes: [],
            curves: [],
            key_trends: [],
            labels: ["+ −", "K", "A", "V", "X", "Y", "R", "I", "1.5 V", "Figure 11.2"],
            summary_en:
              "A series circuit containing four 1.5 V cells connected to a plug key K, an ammeter A, and a nichrome wire resistor XY, with a voltmeter V wired in parallel across terminals X and Y to measure potential difference.",
            summary_hi:
              "चार 1.5 V सेलों वाला श्रेणीक्रम परिपथ, जो प्लग कुंजी K, ऐमीटर A और नाइक्रोम तार प्रतिरोधक XY से जुड़ा है। विभवांतर मापने के लिए वोल्टमीटर V को सिरों X और Y के समांतर क्रम में जोड़ा गया है।",
          },
          table: null,
          equation: null,
          verification: {
            tier_passed: 3,
            valid_syntax: true,
            valid_symbolic: true,
            structural_valid: true,
            confidence: "high",
            warnings_en: [],
            warnings_hi: [],
          },
        },
        {
          block_id: "p1_b05_steps_text",
          page_number: 1,
          order_index: 4,
          block_type: "text",
          source_crop: {
            region_id: "p1_r05_steps_text",
            page_number: 1,
            block_type: "text",
            bbox: { x1: 240, y1: 2255, x2: 2150, y2: 2480 },
            image_path: "",
            image_width: 1910,
            image_height: 225,
            caption_text: null,
            image_base64: null,
            crop_url: null,
            order_index: 4,
          },
          text_en:
            "Next, connect two cells in the circuit and note the respective readings of the ammeter and voltmeter for the values of current through the nichrome wire and potential difference across the nichrome wire. Repeat the above steps using three cells and then four cells in the circuit separately. Calculate the ratio of V to I for each pair of potential difference V and current I.",
          text_hi:
            "इसके पश्चात परिपथ में दो सेल जोड़िए और नाइक्रोम तार से प्रवाहित धारा तथा उसके सिरों के बीच विभवांतर के मान के लिए क्रमशः ऐमीटर तथा वोल्टमीटर के पाठ्यांक नोट कीजिए। उपर्युक्त चरणों को तीन सेलों तथा फिर चार सेलों के साथ अलग-अलग दोहराइए। प्रत्येक जोड़े के लिए अनुपात V बटा I ज्ञात कीजिए।",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
        {
          block_id: "p1_b06_table",
          page_number: 1,
          order_index: 5,
          block_type: "table",
          source_crop: {
            region_id: "p1_r06_table",
            page_number: 1,
            block_type: "table",
            bbox: { x1: 300, y1: 2510, x2: 2100, y2: 2890 },
            image_path: "",
            image_width: 1800,
            image_height: 380,
            caption_text: "Activity 11.1 Observation Table — V / I Ratio",
            image_base64: null,
            crop_url: null,
            order_index: 5,
          },
          text_en: null,
          text_hi: null,
          diagram: null,
          table: {
            headers: [
              "S. No.",
              "Number of cells used in the circuit",
              "Current through nichrome wire, I (A)",
              "Potential difference across wire, V (V)",
              "V / I (V/A)",
            ],
            rows: [
              ["1", "1", "—", "—", "—"],
              ["2", "2", "—", "—", "—"],
              ["3", "3", "—", "—", "—"],
              ["4", "4", "—", "—", "—"],
            ],
            notes: [
              "Students record measured ammeter current I and voltmeter reading V for 1 to 4 cells.",
              "In an ohmic conductor at constant temperature, the ratio V/I stays nearly constant.",
            ],
            summary_en:
              "Observation table for Activity 11.1 with four trials (1, 2, 3, and 4 cells) comparing measured current I in amperes, potential difference V in volts, and the calculated ratio V/I.",
            summary_hi:
              "क्रियाकलाप 11.1 की प्रेक्षण तालिका जिसमें 1, 2, 3 तथा 4 सेलों के लिए धारा I (एम्पियर), विभवांतर V (वोल्ट) और अनुपात V/I दर्ज किया जाता है।",
          },
          equation: null,
          verification: {
            tier_passed: 3,
            valid_syntax: true,
            valid_symbolic: true,
            structural_valid: true,
            confidence: "high",
            warnings_en: [],
            warnings_hi: [],
          },
        },
        {
          block_id: "p1_b07_equation",
          page_number: 1,
          order_index: 6,
          block_type: "equation",
          source_crop: {
            region_id: "p1_r07_equation",
            page_number: 1,
            block_type: "equation",
            bbox: { x1: 720, y1: 2940, x2: 1680, y2: 3060 },
            image_path: "",
            image_width: 960,
            image_height: 120,
            caption_text: "Ohm's Law",
            image_base64: null,
            crop_url: null,
            order_index: 6,
          },
          text_en: null,
          text_hi: null,
          diagram: null,
          table: null,
          equation: {
            latex: "V = I R",
            domain: "physics_units",
            spoken_en:
              "V equals I times R. Potential difference V across a metallic wire is directly proportional to current I, provided temperature remains constant.",
            spoken_hi:
              "V बराबर I गुना R। यदि ताप समान रहे तो किसी धातु के तार के सिरों के बीच विभवांतर V उसमें प्रवाहित धारा I के समानुपाती होता है।",
            is_multi_step: true,
            steps: [
              {
                latex: "V \\propto I",
                explanation_en: "Potential difference is directly proportional to electric current at constant temperature.",
                explanation_hi: "नियत ताप पर विभवांतर विद्युत धारा के समानुपाती होता है।",
              },
              {
                latex: "\\frac{V}{I} = \\text{constant} = R",
                explanation_en: "The constant ratio of voltage to current is defined as resistance R in ohms.",
                explanation_hi: "विभवांतर और धारा का नियत अनुपात प्रतिरोध R (ओम में) कहलाता है।",
              },
              {
                latex: "V = I R",
                explanation_en: "Rearranging gives Ohm's Law: voltage equals current multiplied by resistance.",
                explanation_hi: "पुनर्व्यवस्थित करने पर ओम का नियम मिलता है: V बराबर I गुना R।",
              },
            ],
          },
          verification: {
            tier_passed: 3,
            valid_syntax: true,
            valid_symbolic: true,
            structural_valid: true,
            confidence: "high",
            warnings_en: [],
            warnings_hi: [],
          },
        },
      ],
    },
  ],
};

export async function fetchDemoDocument(): Promise<{
  doc: DocumentAnalysisResponse;
  isLiveDemoJson: boolean;
}> {
  for (const url of ["/demo/leph202/document.json", "/demo/ncert_p175.json"]) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!res.ok) continue;
      const parsed = (await res.json()) as DocumentAnalysisResponse;
      if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0 && parsed.pages[0].blocks.length > 0) {
        return { doc: parsed, isLiveDemoJson: true };
      }
    } catch {
      // try next default document
    } finally {
      clearTimeout(timerId);
    }
  }
  return { doc: SAMPLE_DOCUMENT, isLiveDemoJson: false };
}
