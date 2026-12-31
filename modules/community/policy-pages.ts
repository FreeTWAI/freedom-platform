import {escapeHtml as esc,publicPageMeta} from '../../packages/shared/html.js';
import {COMMUNITY_GROUPS,isSafeInviteUrl} from '../community-hub/index.js';

export const POLICY_UPDATED='2026-12-27';
export type PolicyFeatures={wall:boolean;emailCode:boolean;agentForum:boolean};

const intro={
  rules:'自由工坊讓會員分享連結、作品與活動，一起交流。FreeTWAI/freedom-platform 的維護者負責會員入口、中央資料庫與跨模組規則。以下說明在這裡參與和投稿的約定。',
  privacy:'這份說明涵蓋自由工坊的會員入口與社群服務。FreeTWAI/freedom-platform 的維護者負責會員入口、中央資料庫與跨模組規則。',
};

function discordLink(){
  const url=COMMUNITY_GROUPS.find(group=>group.id==='discord-freedom')?.url;
  return url&&isSafeInviteUrl(url)
    ? `<a href="${esc(url)}" rel="noopener noreferrer">Discord・自由工坊</a>`
    : 'Discord・自由工坊';
}

function rulesBody({wall}:PolicyFeatures){
  return `
<section><h2>誰維護自由工坊</h2>
<p>${esc(intro.rules)}</p>
</section>
<section><h2>尊重他人和創作者</h2>
<p>請勿騷擾、詐騙、洗版或公開別人的私人資料。只分享你有權使用的內容，標明作者、來源和授權條件。投稿技能書時，請確認公開介紹與來源的範圍，遵守原專案授權。</p>
</section>
<section><h2>分享前先看誰能讀</h2>
<p>發布公開連結或程式庫分享後，知道網址的人就能查看和轉傳分享頁。其他內容依原本的公開設定顯示。</p>
${wall?'<p>分享時請看「公開列在首頁」。符合條件的新分享預設勾選，你可以在送出前取消，也可以稍後在分享頁更改。取消列出後，原本公開的網址仍可開啟。</p>':''}
</section>
<section><h2>討論與管理</h2>
<p>分享的論壇限有權查看該分享的會員閱讀。發文者可以移除自己的文章，首位分享者也能移除該分享下的討論。這項權限只適用於該處，公會職稱本身不授予全站審核權。</p>
</section>
<section><h2>每日限額</h2>
<p>下列限額依台灣時間每天午夜重新計算。新增連結、程式庫或活動分享時，如果你當天已首發 20 項，就無法再新增。分享論壇的主題和回覆合計每天最多 100 則，移除後仍計入。動態另計，每天最多 20 篇貼文、100 則留言。</p>
</section>
<section><h2>撤回分享</h2>
<p>可以透過會員 API 撤回自己的分享，系統會扣回這次分享的貢獻。若還有人分享同一項目，頁面可能繼續公開。最後一人撤回後，分享頁會停止公開，日後重新分享可能再開放。撤回分享不會刪除來源網站的內容。</p>
</section>
<section><h2>檢舉不當分享</h2>
<p>在分享頁選擇檢舉，寫下原因。帳號已滿七天、檢舉時未分享該項目且目前也沒在分享的會員，才計入隱藏門檻。測試帳號不計。同一項目累積三位符合條件的會員檢舉，且這些檢舉都尚未處理時，系統會先隱藏該項目。管理員可恢復或確認下架。單是隱藏不會扣回貢獻。</p>
</section>
<section><h2>拒絕聯絡</h2>
<p>開放封鎖時，封鎖會移除雙方好友關係和待回覆的好友邀請，雙方不能再互傳私訊或邀請彼此為好友。待回覆的小隊邀請也會撤回。過去的訊息、共同聊天室與公會、小隊資格仍保留。對方仍可能從公開網址閱讀你的內容。開放會員檢舉時，也可以從會員檢舉功能反映騷擾等問題。</p>
</section>
<section><h2>貢獻與交易</h2>
<p>社群貢獻不保證獲得 XP、收入或工作。自由工坊未開放平台金流，也不代收款項。訂單和分配紀錄不能證明銀行已入帳。</p>
</section>
<section><h2>有疑問或想反映處理結果</h2>
<p>可到 ${discordLink()} 詢問聯絡方式。這是公開社群，目前沒有公布正式人工申訴管道。請勿張貼私人對話、帳號資料或檢舉證據。另見<a href="/privacy">隱私說明</a>。</p>
</section>`;
}

function privacyBody({wall,emailCode,agentForum}:PolicyFeatures){
  return `
<section><h2>適用範圍</h2>
<p>${esc(intro.privacy)}</p>
</section>
<section><h2>帳號</h2>
<p>以 Email 加入時，工坊記錄信箱與顯示名稱。沒填暱稱時，系統可先產生一個名稱。設定工坊密碼後，資料庫保存加鹽的密碼雜湊值。使用 Google 或 LINE 登入時，工坊會記錄帳號連結。用 Google 新建的帳號可以沒有工坊密碼。</p>
${emailCode?'<p>用 Email 驗證碼新建的帳號也沒有工坊密碼。日後可在密碼登入畫面用「忘記密碼」設定。</p>':''}
</section>
<section><h2>分享連結與公開資料</h2>
<p>分享時會記錄分享者、網址、類型、標題、時間、附上的介紹與分享狀態。編輯中的部分草稿會暫存在瀏覽器分頁。工坊也會記錄再分享、認領、推廣點閱和貢獻。</p>
<p>公開的連結和程式庫分享頁可以直接轉傳，訪客能看到標題、目的網址、分享數及可用的專案資訊。公開活動、作品與服務另有公開頁面。開啟名片分享後，有網址的人能看見你選擇公開的欄位和圖片。關閉名片分享可以停用該連結。個人頁和動態貼文各有自己的公開設定。</p>
</section>
${wall?`<section><h2>誰會在首頁看到你</h2>
<p>訪客能在首頁看到近期公開活動、公會技能書的程式庫，以及同意列出的公開分享。「公開列在首頁」在符合條件的新分享中預設開啟。送出前可取消，送出後也能在分享頁調整。功能開放前或關閉期間的分享，以及 Agent 建立的分享，要由你選擇公開列出才會出現在首頁。</p>
<p>首頁和公開分享頁可能顯示首位分享者的顯示名稱（公會長）、標題、網域、類型、時間、已有的預覽圖，以及群組人數、討論主題數和再分享數。列出的分享可能被搜尋引擎收錄。取消列出會從首頁移除，知道公開網址的人仍可閱讀。遭檢舉而隱藏或已下架的分享會從首頁移除。</p>
</section>`:''}
<section><h2>論壇、群組與私訊</h2>
<p>工坊記錄群組的加入與離開、討論的作者、標題、內文和時間。論壇和群組文字只供有權閱讀的會員查看。分享論壇文章移除後，資料庫仍保留原文與移除紀錄。</p>
<p>私訊和聊天室會記錄發送者、對象或頻道、文字及上傳的圖片。閱讀須有相應的對話或頻道權限。撤回訊息後，圖片檔案可能仍在儲存空間裡。</p>
</section>
<section><h2>活動報名</h2>
<p>工坊記錄會員身分或訪客填寫的姓名、信箱，以及報名狀態、時間與適用的邀請來源。候補、提醒和出席也會留下紀錄。主辦人的參加名單會顯示會員資料摘要與報名時間。訪客在這份名單上只顯示報名時間。</p>
</section>
<section><h2>登入、安全與使用紀錄</h2>
<p>登入 Cookie 用來辨認你的連線，最長有效 30 天。工坊會記錄連線的雜湊識別碼、有效期限與最近活動時間。會員網頁另從登入資料取得防止跨站冒用的驗證值（CSRF），在變更資料時隨請求標頭送出。這個值沒有另存成 Cookie。Google 登入流程另用最長 10 分鐘的暫時 Cookie。</p>
${emailCode?'<p>申請 Email 驗證碼時，瀏覽器也會收到暫時 Cookie，用來核對發起登入的瀏覽器。工坊保存流程識別碼、Email 和驗證碼的雜湊值，不保存驗證碼本身。</p>':''}
<p>能取得來源 IP 時，工坊會用它限制請求頻率、防止濫用。推廣連結會用會員身分或由網路和瀏覽器資訊產生的識別碼排除重複點閱。開啟搜尋和參與量測時，會記錄會員、時間、搜尋結果數與開啟的結果類型。</p>
</section>
<section><h2>哪些情況會收到信</h2>
<p>啟用寄信時，工坊會依你的操作寄出信箱驗證、密碼設定或重設連結。變更登入信箱時，新信箱會收到確認信，原信箱會收到通知。</p>
${emailCode?'<p>申請登入或加入時，工坊會寄出六位數驗證碼，限用一次，十分鐘內有效。</p>':''}
<p>活動信件用來確認或管理報名、通知候補遞補、異動或取消。要取消尚未寄出的提醒，請到該活動的參與設定，取消勾選並按「儲存提醒選擇」。站內摘要目前不寄 Email。商店若開啟交易通知，另可能寄出訂單確認與查詢、付款異常、出貨或售後回覆信。</p>
</section>
<section><h2>授權 Agent</h2>
<p>你可以建立 Agent 金鑰，選擇允許的讀取、分享、報名或互動操作。工坊記錄名稱、權限、金鑰雜湊值、使用與異動紀錄。金鑰有效期為 90 天，可以提前撤銷。首次公開發布須經你確認。每把金鑰另按世界協調時間（UTC）計算每日限額，預設可公開發布 20 次、互動 100 次。請只交給你信任的工具。異動通知功能啟用時，系統會向你設定的接收端傳送通知。${agentForum?'若你也授權論壇操作，Agent 可在你的閱讀與發文權限內參與討論。':''}</p>
</section>
<section><h2>撤回、停用與保存</h2>
<p>透過會員 API 撤回自己的分享後，其他人仍可能在分享同一項目。檢舉原因和處理狀態也會留存。詳見<a href="/rules">社群規則</a>。</p>
<p>你可以在帳號設定輸入目前的工坊密碼停用帳號。沒有工坊密碼時須先設定。停用會登出所有裝置、撤銷連線和 Agent 金鑰，之後無法登入或自行重新啟用。停用仍保留帳號、分享、討論、訂單與稽核等歷史資料。目前沒有自行刪除全部資料的功能。</p>
<p>排程會分批清理建立超過一小時的分享預覽暫存、超過 30 天的 Agent 異動事件，以及過期超過一天的密碼重設和信箱驗證或變更憑證。超過一天的登入嘗試和限流計數也會分批清理。部分過期或已撤銷的登入紀錄會因關聯或保留規則繼續保存。</p>
<p>訂單聯絡資料遮蔽功能開啟時，相關訂單須完成履約或取消至少 180 天，並符合其他條件才會處理。停止顯示後，媒體檔案和備份仍可能保留。</p>
</section>
<section><h2>服務與外部連線</h2>
<p>公開站的部署設定使用 Cloudflare Workers 處理請求、R2 儲存媒體，透過 Cloudflare Hyperdrive 連到 PlanetScale 的 PostgreSQL 資料庫。帳號與活動信件透過 Cloudflare 的寄信服務寄出，寄件地址是 no-reply@mail.freetwai.com。取得連結預覽或核對程式庫時，工坊可能連到來源網站或 GitHub。平台金流未開放，工坊不代收款項。</p>
</section>
<section><h2>查詢或要求處理個人資料</h2>
<p>可先到 ${discordLink()} 詢問如何聯絡維護者。請勿在公開頻道貼出信箱、密碼、驗證碼、金鑰或私人資料。</p>
</section>`;
}

export function renderPolicyPage(kind:'rules'|'privacy',origin:string,features:PolicyFeatures):string{
  const titles={rules:'社群規則',privacy:'隱私說明'};
  const title=titles[kind]+' · 自由工坊';
  const other=kind==='rules'?'privacy':'rules';
  return `<!doctype html>
<html lang="zh-Hant"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${publicPageMeta({origin,path:'/'+kind,title,documentTitle:title,description:intro[kind]})}
<link rel="stylesheet" href="/event-page.css">
</head><body>
<header><nav aria-label="自由工坊">
<a href="/"><img class="logo" src="/brand/freedom-workshop-compact-transparent.webp" alt="自由工坊首頁" width="132" height="44"></a>
<a class="btn" href="/${other}">${titles[other]}</a>
</nav></header>
<main><h1>${titles[kind]}</h1>
<p>最後更新 <time datetime="${POLICY_UPDATED}">${POLICY_UPDATED}</time></p>
<p>本頁依自由工坊 0.16.0（${POLICY_UPDATED}）的實際功能撰寫，尚未經法律專業審閱。</p>
${kind==='rules'?rulesBody(features):privacyBody(features)}
</main></body></html>`;
}
