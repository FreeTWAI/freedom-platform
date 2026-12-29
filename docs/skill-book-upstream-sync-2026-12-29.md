# 2026 年 12 月 29 日技能書上游核對

合併 [#1411](https://github.com/FreeTWAI/freedom-platform/pull/1411)、[#1414](https://github.com/FreeTWAI/freedom-platform/pull/1414) 與 [#1415](https://github.com/FreeTWAI/freedom-platform/pull/1415) 後共 59 本。與本輪開始時的讀本相比，36 本有上游更新。35 本已同步，裂潮卡牌保留包含教學檔案的版本。簡報小幫手與 Control AI Chat 已對齊原作。

這份紀錄核對原作倉庫、預設分支、讀本引用路徑、版本與授權標示。各專案的執行檔、安裝程序及外部服務未在本輪執行。下表可開啟兩個固定版本之間的差異。

| 技能書 | 原版本 → 上游版本 | 處理結果 |
| --- | --- | --- |
| [local-workspace-mcp](https://freetwai.com/development/skills/local-workspace-mcp) | [71dfd5d6c → 7e37967dc](https://github.com/arumwu/local-workspace-mcp/compare/71dfd5d6c4884c218b0c2365eb68fb8dde5d7cc1...7e37967dca7b829d9841c4277cc5542331b05402) | 補上 Windows 以 WSL 使用文件模式的條件，保留原生支援限制。 |
| [editkin](https://freetwai.com/development/skills/editkin) | [41163ea55 → 51b1e3172](https://github.com/Hao0321/Editkin/compare/41163ea553f79fd58abe5d7bedea91af6a2d1c38...51b1e3172142fffcf8da1d7110377caa3b42f9f4) | 採用新增授權公告的 README。GPL 原始碼停在 0.15.0-preview.20261029，0.16.0 起另行閉源發行。 |
| [positioning-companion](https://freetwai.com/development/skills/positioning-companion) | [d06da737b → d9426fd86](https://github.com/jason201385-commits/positioning-companion/compare/d06da737b7ad10955b2f0d974bf4acf841492572...d9426fd86cfa0248208f4d4605b1f78b4115d799) | 新版提供定位報告與驗證項目，導讀仍以自我定位為起點。 |
| [web-comfyui](https://freetwai.com/development/skills/web-comfyui) | [0836b10f7 → bba851f92](https://github.com/TED-H-com/Web_Comfyui/compare/0836b10f783886df7c5193e8d7ba129d5fea6ddb...bba851f92ff6401ada942f831bcf49db25ac6584) | 更新至 v1.1.1 說明，保留示範站與本機環境差別。 |
| [aiwff-runtime](https://freetwai.com/development/skills/aiwff-runtime) | [94b94abf6 → 5ca1a6d1b](https://github.com/zaxardery8011-design/aiwff-runtime/compare/94b94abf6d0656de0a5998da4c4141d2e9971a7c...5ca1a6d1baa4a53d10267a575933cb183b240ace) | 核對繁中說明中的模擬模式及實際使用條件。 |
| [anti-gambling-trader-tw](https://freetwai.com/development/skills/anti-gambling-trader-tw) | [9d938b64c → 67fb1ea23](https://github.com/mars-tw/anti-gambling-trader-tw/compare/9d938b64c80ee29363aed496ba4e61d9110a7222...67fb1ea232a36be90c0cb71a0a193b9d8b821adf) | 原作已發行 0.4.3，對照 README 和使用手冊。 |
| [web-card-game-skill](https://freetwai.com/development/skills/web-card-game-skill) | [d690b88ea → c90fc919b](https://github.com/mars-tw/web-card-game-skill/compare/d690b88ea23333d53d9126c51127ded6b24b4927...c90fc919b997752a45c4e457a86e43d1cada1d11) | 保留原版。1.4.0 已移除練習引用的 SKILL.md，原始讀本仍可讀。 |
| [line-persona](https://freetwai.com/development/skills/line-persona) | [d07131c9c → 412a864d9](https://github.com/zaxardery8011-design/line-persona/compare/d07131c9cb45f9037d272a176d7ce788542884f7...412a864d95bcf452b3b60a98738de20cb2aa3a44) | 核對新版說明和使用邊界，維持對話範本練習。 |
| [open-seo-advisor](https://freetwai.com/development/skills/open-seo-advisor) | [f6178d797 → c3d1771ae](https://github.com/mars-tw/open-seo-advisor-skill/compare/f6178d797b45705b5b77f83507366a72eac34bde...c3d1771ae1aa4cd5899b5b892c0b157caf8e5263) | 更新入門讀本、快速開始及 SKILL.md 連結。 |
| [autovtuber](https://freetwai.com/development/skills/autovtuber) | [1c4d045d5 → 6c02e240f](https://github.com/Lee-unhn/AutoVtuber/compare/1c4d045d5bf602561953adfe914e033364131600...6c02e240fd71ec021a40d7ceca882b1c069a02f1) | 上游清理測試文件內的本機路徑，導讀引用檔未改。 |
| [coding-audit-harness](https://freetwai.com/development/skills/coding-audit-harness) | [c4526624f → 7963a685c](https://github.com/weiwei-alvin/software-development-assurance-harness/compare/c4526624f65530c009c57b9add233b1060fa01df...7963a685cd2f20d300c2b149461812cdecf2b3f3) | 上游調整 Critical PASS 的人工確認，保留人工審查要求。 |
| [webchat-mcp](https://freetwai.com/development/skills/webchat-mcp) | [a9b5f7787 → fa0538cf1](https://github.com/JS-PACKAGE/WebChatMCP.js/compare/a9b5f77874cdb4de669c89a3b7d7fd76d2cd8a44...fa0538cf189acd85263ddad7c0e3c5b5ccaf83f9) | 更新閱讀來源，維持本機橋接功能的定位。 |
| [gemini-voice-lab](https://freetwai.com/development/skills/gemini-voice-lab) | [c8f693312 → 397ca85a3](https://github.com/Rumi-3653/gemini-voice-lab/compare/c8f6933127ca1d6ba65d0ce47075cfab4b5a0285...397ca85a3ecb1573d36dafcaa7969f7c076abd5f) | 新版新增用途範本與音檔，仍以離線練習起步。 |
| [human-mode](https://freetwai.com/development/skills/human-mode) | [b2f5bc19f → 532d22e1e](https://github.com/madeofroc-arch/AI-Detox-Center/compare/b2f5bc19f2f22b18285dfe360a5d77acbda63ca1...532d22e1e722cb37d419f1b14c6a7c27fe5ba772) | 上游新增範例回合說明，沿用原作與策展署名。 |
| [project-hub](https://freetwai.com/development/skills/project-hub) | [cfe3ab221 → f46d2f6bc](https://github.com/kieiken/project-hub/compare/cfe3ab221f03f84d334ae7b97608dd31f3e643be...f46d2f6bc593da98d65fc234622b3c103da1dd3d) | 區分 4.126.111 原始碼、Mac 和 Windows 發行編號，標明不同語言的支援說明差異。 |
| [taiwanese-english-checker](https://freetwai.com/development/skills/taiwanese-english-checker) | [525323739 → f76e9f93e](https://github.com/WilsonAImaster/taiwanese-english-checker/compare/52532373959436a875fd94209bf32df48bfe8dc9...f76e9f93e59427c748c926d4b5c7531ee1b333ac) | 核對教學例句及情境包，維持原練習。 |
| [career-guide](https://freetwai.com/development/skills/career-guide) | [4f7f7fafe → 8fe503c7f](https://github.com/FreeTWAI/freedom-skill-career-guide/compare/4f7f7fafec4237ba8c63986ec2c07f026e4e34a8...8fe503c7f30c6756cbe79932a07057eeaec39a66) | 對照新增的職涯分類、評估矩陣和里程碑。 |
| [supplier-client](https://freetwai.com/development/skills/supplier-client) | [53fd5b0ac → 260dc26af](https://github.com/FreeTWAI/freedom-supplier-client/compare/53fd5b0ac4a1b67ccd71a8cc4ba092ea15bb3534...260dc26afb7931e3f66123ca34796825d6431aaf) | 核對套件與讀取範圍，供貨操作仍回平台進行。 |
| [storefront](https://freetwai.com/development/skills/storefront) | [9823df79f → 282c11270](https://github.com/FreeTWAI/freedom-storefront/compare/9823df79f8eee86008c269437880ed2e49bdc394...282c1127097190fec97a1b08f7fcd3811bdffe8a) | 同步原作閱讀連結與頁面顯示的短版號，站內應用版號維持獨立。 |
| [community-ops](https://freetwai.com/development/skills/community-ops) | [44e14e930 → d347090cb](https://github.com/FreeTWAI/freedom-skill-community-ops/compare/44e14e93038caa640ce4ccc4ca22e6326757c24b...d347090cb98ea08c42c25db9d72bc5401d6111c8) | 更新社群接待手冊來源，維持人工接待示例。 |
| [partnership](https://freetwai.com/development/skills/partnership) | [40bde2433 → 5922d735f](https://github.com/FreeTWAI/freedom-skill-partnership/compare/40bde2433e7779dd402797104a09aec72f112810...5922d735fce93c0ddf1ae77b5bd0ab4e93fe8081) | 同步合作訪談與提案手冊來源。 |
| [reconciliation](https://freetwai.com/development/skills/reconciliation) | [0cb216a37 → a3060cb2d](https://github.com/FreeTWAI/freedom-skill-reconciliation/compare/0cb216a37f1ba5a00cfe467053130f31b710d9cf...a3060cb2d4e5c0864d30801138e53812234e024d) | 核對對帳手冊，實收核實仍由商家負責。 |
| [project-delivery](https://freetwai.com/development/skills/project-delivery) | [8fef03e15 → e98dadf45](https://github.com/FreeTWAI/freedom-skill-project-delivery/compare/8fef03e153463a91e9253705becef6d3a744207e...e98dadf45cbb0399136569cef5cfc2458e1478b6) | 同步專案交付文件與驗收練習來源。 |
| [agent-kit](https://freetwai.com/development/skills/agent-kit) | [201fdab80 → fc8a64570](https://github.com/FreeTWAI/freedom-agent-kit/compare/201fdab8017e2850bafc7b2f1e8dec7e4c0d6233...fc8a64570a89f271c3446b82a32abe5967f06899) | 核對 README、套件版本與平台連線說明。 |
| [project-template](https://freetwai.com/development/skills/project-template) | [9bc7cee3f → a849dd54a](https://github.com/FreeTWAI/freedom-project-template/compare/9bc7cee3f98d21da3156e5a67bfa63dc63a4615e...a849dd54a511b5a51c7df2e602b68cd0f8c4f1e2) | 同步啟動範本和初始化文件。 |
| [social-post](https://freetwai.com/development/skills/social-post) | [c2641ba5a → a4832ae06](https://github.com/Hao0321/claude-skill-social-post/compare/c2641ba5ac7d7f722f1cef54b03fbfe553502c7b...a4832ae06ed82e59d40e8859a086c21ec23512f9) | 依 v2.6.1 來源更新說明，平台實際可用性仍依各功能驗收。 |
| [pos-pro](https://freetwai.com/development/skills/pos-pro) | [265694546 → 74627d9ee](https://github.com/Hao0321/pos-pro/compare/2656945463e95d155fffca19de18014f5f0d75db...74627d9ee6fd56a7a6472a6947f8c951ffc9b51b) | 同步 v2.16.0，保留本機資料與選用同步的說明。 |
| [security-scanner](https://freetwai.com/development/skills/security-scanner) | [e0e69ba01 → 15c495c9c](https://github.com/TED-H-com/ai-security-scanner/compare/e0e69ba01ec16367982bb28fac08c53749618250...15c495c9c9f368679870f2d32e06d79ba8c4268f) | 由 #1414 先行更新。核對 v0.9.1 遮蔽版報告，保留 v0.8.1 截圖標示。 |
| [ai-sister](https://freetwai.com/development/skills/ai-sister) | [5e03e2bb1 → 32868e4e1](https://github.com/TED-H-com/AI-Sister/compare/5e03e2bb10b2ff3f843cb029334a0e338c88cfed...32868e4e11743ff966bbb69639ed50f34cd68b9d) | 更新至 alpha.174，註明 Windows 預發版與 Linux X11 預覽版。 |
| [multi-ai-desktop](https://freetwai.com/development/skills/multi-ai-desktop) | [0f0d044da → ed9de9f4d](https://github.com/TED-H-com/multi-ai-chat-desktop/compare/0f0d044daf6785d0485e8fec8d1c8c579ecd57ab...ed9de9f4d75b564a71a34440889fa6595a3e89d5) | 核對 v1.9.11 並補列 NOTICE.md，紀念主題美術另有授權限制。 |
| [multi-ai-chat](https://freetwai.com/development/skills/multi-ai-chat) | [3ebca72b3 → 92bf7c2f5](https://github.com/TED-H-com/multi-ai-chat/compare/3ebca72b35986a0f5c8772b12a74f826d4ddafe9...92bf7c2f53a23c5753bfedc762482ad8eb836209) | 以原作 GitHub v0.5.4 為準，商店更新情形由商店確認。 |
| [music-mv](https://freetwai.com/development/skills/music-mv) | [135560530 → b749a5593](https://github.com/FreeTWAI/freedom-skill-music-mv/compare/135560530626c13ccf5d13c299e683d7bd8f132a...b749a5593e0ffbb295b0089b7d083f976f71cb47) | 同步製作手冊、來源與成果紀錄說明。 |
| [commercial-production](https://freetwai.com/development/skills/commercial-production) | [7c25e5e5d → 553b15628](https://github.com/FreeTWAI/freedom-skill-commercial-production/compare/7c25e5e5db060950b846ac48bfe44bc5cf32f117...553b156280b645084aa829f82200becba84eba9a) | 上游更新驗證測試，引用檔未變。 |
| [event-space](https://freetwai.com/development/skills/event-space) | [574c00b65 → 828081be0](https://github.com/FreeTWAI/freedom-skill-event-space/compare/574c00b651e89248876c2846484c105623076cac...828081be00f96d02851adbb342f74caf3ae52c4a) | 核對場地手冊和排程文件，保留實際訂場限制。 |
| [projection-mapping](https://freetwai.com/development/skills/projection-mapping) | [4d4366950 → a811d7d66](https://github.com/FreeTWAI/freedom-skill-projection-mapping/compare/4d43669501aabbaf329989d32e4e404a80f1a539...a811d7d66d2b128b9f95adce91f8de5d171ad813) | 核對投影提案、解析度與播放規劃文件。 |
| [human-design](https://freetwai.com/development/skills/human-design) | [74f4a7fc6 → 56fee987e](https://github.com/FreeTWAI/freedom-skill-human-design/compare/74f4a7fc6e6abb2bf36a75980ee72448563385d4...56fee987e18c8bfa87029727c21a15655be98de0) | 更新手冊與驗證說明，保留自我反思的範圍。 |

## PR 追蹤

本輪已處理自由工坊主站的兩張待合併 PR。以下連結可查看核對時另有待處理 PR 的原作倉庫。這些倉庫由各自維護者決定合併，技能書只引用已進入原作預設分支的版本。

- [FreeTWAI/freedom-agent-kit](https://github.com/FreeTWAI/freedom-agent-kit/pulls)
- [FreeTWAI/freedom-project-template](https://github.com/FreeTWAI/freedom-project-template/pulls)
- [FreeTWAI/freedom-skill-career-guide](https://github.com/FreeTWAI/freedom-skill-career-guide/pulls)
- [FreeTWAI/freedom-skill-commercial-production](https://github.com/FreeTWAI/freedom-skill-commercial-production/pulls)
- [FreeTWAI/freedom-skill-community-ops](https://github.com/FreeTWAI/freedom-skill-community-ops/pulls)
- [FreeTWAI/freedom-skill-event-space](https://github.com/FreeTWAI/freedom-skill-event-space/pulls)
- [FreeTWAI/freedom-skill-human-design](https://github.com/FreeTWAI/freedom-skill-human-design/pulls)
- [FreeTWAI/freedom-skill-music-mv](https://github.com/FreeTWAI/freedom-skill-music-mv/pulls)
- [FreeTWAI/freedom-skill-partnership](https://github.com/FreeTWAI/freedom-skill-partnership/pulls)
- [FreeTWAI/freedom-skill-project-delivery](https://github.com/FreeTWAI/freedom-skill-project-delivery/pulls)
- [FreeTWAI/freedom-skill-projection-mapping](https://github.com/FreeTWAI/freedom-skill-projection-mapping/pulls)
- [FreeTWAI/freedom-skill-reconciliation](https://github.com/FreeTWAI/freedom-skill-reconciliation/pulls)
- [FreeTWAI/freedom-storefront](https://github.com/FreeTWAI/freedom-storefront/pulls)
- [FreeTWAI/freedom-supplier-client](https://github.com/FreeTWAI/freedom-supplier-client/pulls)
- [Hao0321/ai-media-generator](https://github.com/Hao0321/ai-media-generator/pulls)
- [Hao0321/ai-short-drama](https://github.com/Hao0321/ai-short-drama/pulls)
- [Hao0321/claude-skill-social-post](https://github.com/Hao0321/claude-skill-social-post/pulls)
- [Hao0321/Editkin](https://github.com/Hao0321/Editkin/pulls)
- [Hao0321/pos-pro](https://github.com/Hao0321/pos-pro/pulls)
- [Hao0321/video-autopilot-kit](https://github.com/Hao0321/video-autopilot-kit/pulls)
- [JS-PACKAGE/WebChatMCP.js](https://github.com/JS-PACKAGE/WebChatMCP.js/pulls)
- [madeofroc-arch/AI-Detox-Center](https://github.com/madeofroc-arch/AI-Detox-Center/pulls)
- [mars-tw/anti-gambling-trader-tw](https://github.com/mars-tw/anti-gambling-trader-tw/pulls)
- [mars-tw/open-seo-advisor-skill](https://github.com/mars-tw/open-seo-advisor-skill/pulls)
- [mars-tw/web-card-game-skill](https://github.com/mars-tw/web-card-game-skill/pulls)
- [TED-H-com/ai-security-scanner](https://github.com/TED-H-com/ai-security-scanner/pulls)
- [TED-H-com/multi-ai-chat](https://github.com/TED-H-com/multi-ai-chat/pulls)
- [YuriCrystal/ai-avatar-bot](https://github.com/YuriCrystal/ai-avatar-bot/pulls)
- [zaxardery8011-design/aiwff-runtime](https://github.com/zaxardery8011-design/aiwff-runtime/pulls)

可用 `npm run check:skill-book-upstreams` 重新核對。裂潮卡牌的版本差異預期會持續出現。待新版補回教學檔或導讀改版後再更新。
