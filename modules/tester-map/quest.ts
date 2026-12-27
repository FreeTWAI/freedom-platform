// Guided test path over the same inventory as areas.ts. Each step names the
// inventory features it exercises; default-off features stay in the inventory only.
// Text order matches the interface catalog: zh-Hant, en, ja, ko, es.
import type { Localized, TesterGroupId } from './areas.js';

export type QuestStep = {
  id: string;
  /** Inventory feature ids from areas.ts; the first one with an href is where the step opens. */
  features: readonly string[];
  title: Localized;
  /** What to try. */
  task: Localized;
  /** What to check before marking the step done. */
  check: Localized;
  href?: string;
};
export type QuestStage = { id: string; name: Localized; medal: Localized; steps: readonly QuestStep[] };

export const QUEST_STAGES: readonly QuestStage[] = [
  {
    id: 'arrival',
    name: ['第一關・新手報到', 'Stage 1 · Arrival', '第1関・到着', '1단계 · 도착', 'Etapa 1 · Llegada'],
    medal: ['報到勳章', 'Arrival medal', '到着の勲章', '도착 훈장', 'Medalla de llegada'],
    steps: [
      { id: 'arrival.preview', features: ['entry.preview', 'entry.public'], href: '/',
        title: ['不登入先看看', 'Look around before signing in', 'ログイン前に見てみる', '로그인 전에 둘러보기', 'Explora antes de iniciar sesión'],
        task: ['用沒登入的瀏覽器（或無痕視窗）開啟首頁，瀏覽免費預覽、公開貼文或技能書。', 'Open the home page in a signed-out (or private) window and browse the free preview, public posts or skill books.', '未ログイン（またはシークレット）ウィンドウでトップを開き、無料プレビュー・公開投稿・スキルブックを見ます。', '로그아웃(또는 시크릿) 창에서 첫 화면을 열고 무료 미리보기 · 공개 글 · 스킬북을 둘러보세요.', 'Abre la página en una ventana sin sesión (o privada) y mira la vista previa, publicaciones o libros públicos.'],
        check: ['不用註冊就能讀到內容，且看得出怎麼加入。', 'You can read content without signing up and can tell how to join.', '登録なしで読め、参加方法がわかります。', '가입하지 않아도 읽을 수 있고 참여 방법을 알 수 있습니다.', 'Puedes leer sin registrarte y ves cómo unirte.'] },
      { id: 'arrival.register', features: ['entry.register', 'entry.email'], href: '/',
        title: ['用 Email 註冊', 'Sign up with email', 'メールで登録', '이메일로 가입', 'Regístrate con email'],
        task: ['只填 Email 和密碼註冊；收到驗證信時點開連結。請用你自己的信箱，不要用別人的。', 'Sign up with just an email and password, then open the verification link if one arrives. Use your own mailbox only.', 'メールとパスワードだけで登録し、確認メールが届いたらリンクを開きます。自分のメールだけを使ってください。', '이메일과 비밀번호만으로 가입하고 인증 메일이 오면 링크를 여세요. 본인 메일만 사용하세요.', 'Regístrate solo con email y contraseña y abre el enlace de verificación si llega. Usa solo tu propio correo.'],
        check: ['錯誤訊息看得懂；完成後直接進到下一步，不必填多餘資料。', 'Error messages are clear and you continue without extra fields.', 'エラーがわかりやすく、余計な入力なしで次へ進めます。', '오류 메시지가 이해되고 불필요한 입력 없이 다음으로 넘어갑니다.', 'Los errores se entienden y sigues sin campos de más.'] },
      { id: 'arrival.login', features: ['entry.login', 'entry.password'], href: '/',
        title: ['登出再登入', 'Sign out and back in', 'ログアウトして再ログイン', '로그아웃 후 다시 로그인', 'Cierra sesión y vuelve a entrar'],
        task: ['登出後再登入一次；也試試「忘記密碼」的畫面（不必真的重設）。', 'Sign out and sign in again; also open “Forgot password” (no need to reset).', 'ログアウトして再ログインし、「パスワードを忘れた」画面も開いてみます（再設定は不要）。', '로그아웃 후 다시 로그인하고 “비밀번호 찾기” 화면도 열어 보세요(재설정은 필요 없음).', 'Cierra sesión y entra de nuevo; abre también «Olvidé la contraseña» (sin restablecer).'],
        check: ['按鈕好按、間距足夠；登入後回到原本的位置。', 'Buttons are easy to tap with enough spacing; you return where you were.', 'ボタンが押しやすく間隔も十分で、元の場所に戻ります。', '버튼을 누르기 쉽고 간격이 충분하며 원래 위치로 돌아옵니다.', 'Los botones se pulsan bien y vuelves a donde estabas.'] },
      { id: 'arrival.join', features: ['entry.join'],
        title: ['選主要公會', 'Choose a main guild', 'メインギルドを選ぶ', '주 길드 고르기', 'Elige tu gremio principal'],
        task: ['選一個主要公會完成加入，定位測驗先跳過。', 'Pick one main guild to finish joining and skip the quiz for now.', 'メインギルドを1つ選んで参加を完了し、テストは後回しにします。', '주 길드 하나를 골라 참여를 마치고 테스트는 건너뛰세요.', 'Elige un gremio principal para terminar y deja el test para después.'],
        check: ['選完就能進會員首頁，看得到剛加入的公會。', 'You reach the member home and see the guild you joined.', '会員ホームに入り、参加したギルドが見えます。', '회원 홈에 들어가 가입한 길드가 보입니다.', 'Llegas al inicio y ves el gremio elegido.'] },
      { id: 'arrival.positioning', features: ['entry.positioning'], href: '#positioning',
        title: ['補做定位測驗（選填）', 'Optional direction quiz', '方向性テスト（任意）', '방향 테스트(선택)', 'Test de orientación (opcional)'],
        task: ['到「我的定位」做幾題，可以中途離開再回來。', 'Answer a few questions in “My direction”; leave and come back midway.', '「自分の方向性」で数問答え、途中で離れて戻ります。', '“내 방향”에서 몇 문항 답하고 중간에 나갔다 돌아오세요.', 'Responde algunas preguntas en «Mi orientación»; sal y vuelve a mitad.'],
        check: ['回來時答案還在；結果由你確認後才算數。', 'Your answers are kept, and results count only after you confirm them.', '戻っても回答が残り、確認するまで結果は確定しません。', '돌아와도 답이 남아 있고 확인해야 결과가 확정됩니다.', 'Tus respuestas siguen ahí y el resultado cuenta solo al confirmarlo.'] },
      { id: 'arrival.newbie-village', features: ['entry.newbie-village'], href: '#newbie-village',
        title: ['試試新手村任務', 'Try Newbie Village Quests', 'はじめの村クエストを試す', '초보 마을 퀘스트 체험', 'Prueba las misiones de la aldea inicial'],
        task: ['用合成答案試做測驗、寫方向卡，再清除本機作答與進度；不要填個資。', 'Try the quiz and direction card with synthetic answers, then clear local answers and progress. Do not enter personal data.', '架空の回答でテストと方向性カードを試し、端末の回答と進捗を消去します。個人情報は入力しません。', '가상 답변으로 퀴즈와 방향 카드를 시험한 뒤 로컬 답변과 진행을 지우세요. 개인정보는 입력하지 마세요.', 'Prueba el cuestionario y la tarjeta con respuestas ficticias y borra las respuestas y el progreso locales. No introduzcas datos personales.'],
        check: ['結果只是反思草稿；公會由本人另選。本機進度與勳章不是官方完成或入會紀錄。', 'Results are reflection drafts; guilds are chosen separately. Local progress and medals are not official completion or membership records.', '結果は振り返りの下書きで、ギルドは本人が別に選びます。端末の進捗や勲章は公式な完了・加入記録ではありません。', '결과는 성찰 초안이며 길드는 별도로 직접 선택합니다. 로컬 진행과 훈장은 공식 완료나 가입 기록이 아닙니다.', 'Los resultados son borradores de reflexión; cada persona elige su gremio aparte. El progreso y las medallas locales no son registros oficiales de finalización o afiliación.'] },
    ],
  },
  {
    id: 'home',
    name: ['第二關・首頁與動態', 'Stage 2 · Home and feed', '第2関・ホームとフィード', '2단계 · 홈과 피드', 'Etapa 2 · Inicio y publicaciones'],
    medal: ['動態勳章', 'Feed medal', 'フィードの勲章', '피드 훈장', 'Medalla de publicaciones'],
    steps: [
      { id: 'home.overview', features: ['home.home', 'home.explore'], href: '#home',
        title: ['看懂會員首頁', 'Get to know the home page', '会員ホームを把握する', '회원 홈 살펴보기', 'Conoce el inicio'],
        task: ['打開首頁，展開再收合「探索學習與公會」，按一次「閱讀技能書」。', 'Open home, expand and collapse “Explore learning and guilds”, and press “Read skill book”.', 'ホームで「学習とギルドを探す」を開閉し、「スキルブックを読む」を押します。', '홈에서 “학습과 길드 둘러보기”를 펼쳤다 접고 “스킬북 읽기”를 누르세요.', 'En el inicio, abre y cierra «Explorar aprendizaje y gremios» y pulsa «Leer libro».'],
        check: ['動態在最前面；手機上「＋分享」在第一個畫面就看得到。', 'The feed comes first; on a phone “＋分享” is visible on the first screen.', 'フィードが先頭にあり、スマホでは「＋分享」が最初の画面に見えます。', '피드가 맨 앞에 있고 휴대폰에서는 “＋分享”가 첫 화면에 보입니다.', 'Las publicaciones van primero; en el móvil «＋分享» se ve al inicio.'] },
      { id: 'home.categories', features: ['home.categories', 'home.short'], href: '#home',
        title: ['切換動態分類', 'Switch feed categories', 'フィード分類を切り替える', '피드 분류 전환', 'Cambia de categoría'],
        task: ['在「社群貼文／全部貼文／Short」之間切換。', 'Switch between community posts, all posts and Short.', 'コミュニティ投稿・すべて・Short を切り替えます。', '커뮤니티 글 · 전체 · Short 사이를 전환하세요.', 'Cambia entre comunidad, todas y Short.'],
        check: ['目前選中的分類看得出來，切換不會跳回頂端或卡住。', 'The selected category is clear and switching does not jump or freeze.', '選択中の分類がわかり、切り替えで先頭に戻ったり固まったりしません。', '선택된 분류가 보이고 전환 시 맨 위로 튀거나 멈추지 않습니다.', 'Se ve la categoría elegida y el cambio no salta ni se bloquea.'] },
      { id: 'home.compose', features: ['home.compose'], href: '#home',
        title: ['發一篇測試貼文', 'Publish a test post', 'テスト投稿をする', '테스트 글 올리기', 'Publica una prueba'],
        task: ['寫一篇短貼文（例如「測試週打卡」），也試試發文卡裡的「分享外部連結」。不要放個資。', 'Write a short post (e.g. “test week check-in”) and try “Share an external link” in the post card. No personal data.', '短い投稿（例：「テスト週間チェックイン」）を書き、投稿カードの外部リンク共有も試します。個人情報は書かないでください。', '짧은 글(예: “테스트 주간 체크인”)을 쓰고 글쓰기 카드의 외부 링크 공유도 해 보세요. 개인정보는 넣지 마세요.', 'Escribe algo breve (p. ej. «registro de la semana de pruebas») y prueba compartir un enlace externo. Sin datos personales.'],
        check: ['關閉視窗後草稿還在；發布後直接回到動態看到自己的貼文。', 'Closing keeps the draft; after publishing you see your post in the feed.', '閉じても下書きが残り、公開後はフィードに自分の投稿が表示されます。', '닫아도 초안이 남고 게시 후 피드에서 내 글이 보입니다.', 'Al cerrar se guarda el borrador y al publicar ves tu publicación.'] },
      { id: 'home.sharing', features: ['home.sharing'], href: '#home',
        title: ['查看分享選項', 'Explore sharing options', '共有の選択肢を確認', '공유 옵션 확인', 'Explora las opciones para compartir'],
        task: ['打開「＋分享」，查看「更多」，不送出就關閉。', 'Open “＋分享”, view “更多”, then close without submitting.', '「＋分享」を開き、「更多」を確認し、送信せずに閉じます。', '「＋分享」을 열고 「更多」를 확인한 뒤 제출하지 않고 닫으세요.', 'Abre «＋分享», mira «更多» y cierra sin enviar nada.'],
        check: ['可看到找人合作和共創邀請，關閉後焦點回到分享按鈕。', 'Find collaboration and co-creation invitations. Closing returns focus to the share button.', '協力募集と共同制作の招待が表示され、閉じると共有ボタンにフォーカスが戻ります。', '협업 찾기와 공동 제작 초대가 보이고 닫으면 공유 버튼으로 초점이 돌아옵니다.', 'Aparecen las opciones de colaboración y cocreación. Al cerrar, el foco vuelve al botón de compartir.'] },
      { id: 'home.interactions', features: ['home.interactions'], href: '#home',
        title: ['按讚與留言', 'Like and comment', 'いいねとコメント', '좋아요와 댓글', 'Me gusta y comentarios'],
        task: ['在別人的貼文按讚、留言，再取消讚；長貼文試試「顯示全文／收合」。', 'Like and comment on a post, then unlike it; try “Show more/less” on a long post.', '投稿にいいねとコメントをし、いいねを取り消します。長文で「全文表示／折りたたむ」も試します。', '글에 좋아요와 댓글을 남기고 좋아요를 취소하세요. 긴 글은 “전체 보기 / 접기”도 해 보세요.', 'Da me gusta y comenta, luego quita el me gusta; prueba «Ver más/menos».'],
        check: ['數字立刻更新，重新整理後仍一致；留言不會重複出現。', 'Counts update at once and match after reload; comments do not duplicate.', '数がすぐ更新され、再読み込み後も一致し、コメントが重複しません。', '숫자가 바로 바뀌고 새로 고침 후에도 같으며 댓글이 중복되지 않습니다.', 'Los números cambian al instante, coinciden al recargar y no hay duplicados.'] },
    ],
  },
  {
    id: 'guild',
    name: ['第三關・公會與技能書', 'Stage 3 · Guilds and skill books', '第3関・ギルドとスキルブック', '3단계 · 길드와 스킬북', 'Etapa 3 · Gremios y libros'],
    medal: ['公會勳章', 'Guild medal', 'ギルドの勲章', '길드 훈장', 'Medalla del gremio'],
    steps: [
      { id: 'guild.list', features: ['guilds.list'], href: '#guilds',
        title: ['瀏覽職業公會', 'Browse guilds', 'ギルドを見る', '길드 둘러보기', 'Explora los gremios'],
        task: ['看看主要與次要公會的位置，找一個還沒加入的公會。', 'Find your main and secondary guilds, then one you have not joined.', 'メイン・サブギルドの位置を確認し、未参加のギルドを探します。', '주 · 보조 길드 위치를 보고 아직 가입하지 않은 길드를 찾으세요.', 'Ubica tus gremios principal y secundarios y uno al que no perteneces.'],
        check: ['已加入、未加入分得清楚；卡片大小一致。', 'Joined and not-joined are clearly separated and cards are the same size.', '参加済み・未参加が分かれ、カードの大きさがそろっています。', '가입 · 미가입이 구분되고 카드 크기가 같습니다.', 'Se distinguen los unidos de los demás y las tarjetas son iguales.'] },
      { id: 'guild.dialog', features: ['guilds.dialog', 'guilds.launchpad'], href: '#guilds',
        title: ['進入公會', 'Enter a guild', 'ギルドに入る', '길드 입장', 'Entra en un gremio'],
        task: ['在已加入的公會按「進入公會」，切換總覽、公告、成員與技能書庫。', 'Press “Enter guild” on a joined guild and switch between overview, announcements, members and library.', '参加中のギルドで「ギルドに入る」を押し、概要・お知らせ・メンバー・書庫を切り替えます。', '가입한 길드에서 “길드 입장”을 누르고 개요 · 공지 · 멤버 · 서고를 전환하세요.', 'Pulsa «Entrar al gremio» y cambia entre resumen, avisos, miembros y biblioteca.'],
        check: ['可用 Esc 或關閉鈕離開，焦點回到原按鈕。', 'Esc or the close button exits and focus returns to the button.', 'Esc か閉じるボタンで閉じ、フォーカスが元のボタンに戻ります。', 'Esc나 닫기 버튼으로 나가고 포커스가 원래 버튼으로 돌아옵니다.', 'Esc o cerrar te saca y el foco vuelve al botón.'] },
      { id: 'guild.public', features: ['guilds.public'], href: '#guilds/guild_talent_direction',
        title: ['分享公開公會頁', 'Share a public guild page', '公開ギルドページを共有', '공개 길드 페이지 공유', 'Comparte la página pública'],
        task: ['開啟人才與方向公會的公開頁，試試「複製公會網址」，用無痕視窗打開該網址。', 'Open the Talent & Direction Guild public page, copy its link and open it in a private window.', '人材と方向ギルドの公開ページで URL をコピーし、シークレットウィンドウで開きます。', '인재와 방향 길드 공개 페이지에서 주소를 복사해 시크릿 창에서 여세요.', 'Abre la página pública del gremio, copia el enlace y ábrelo en una ventana privada.'],
        check: ['未登入也看得到公會介紹與技能書，沒有顯示成員的私人資料。', 'Signed out you see the guild and its books, with no private member data.', '未ログインでも紹介とスキルブックが見え、メンバーの個人情報は表示されません。', '로그아웃 상태에서도 소개와 스킬북이 보이고 회원 개인정보는 없습니다.', 'Sin sesión ves el gremio y sus libros, sin datos privados.'] },
      { id: 'guild.shelf', features: ['skills.shelf'], href: '#skills',
        title: ['逛技能書架', 'Browse the skill shelf', 'スキル本棚を見る', '스킬 서가 둘러보기', 'Recorre el estante'],
        task: ["開啟「探索」，在「檢視」選「資源」。找出社群技能書與公會指定技能書，用搜尋找一本書。", "Open “探索” and choose “資源” in “檢視”. Find community and guild skill books and search for one book.", "「探索」を開き、「檢視」で「資源」を選びます。コミュニティとギルド指定のスキルブックを見つけ、1冊検索します。", "“探索”의 “檢視”에서 “資源”을 고르세요. 커뮤니티 · 길드 지정 스킬북을 찾고 한 권을 검색하세요.", "Abre «探索» y elige «資源» en «檢視». Encuentra libros de la comunidad y del gremio y busca uno."],
        check: ['未解鎖的書仍可免費預覽；書封與文字在手機上不擠。', 'Locked books can still be previewed; covers and text fit on a phone.', '未解放の本もプレビューでき、スマホでも表紙と文字が窮屈になりません。', '잠긴 책도 미리보기가 되고 휴대폰에서도 표지와 글이 답답하지 않습니다.', 'Los libros bloqueados se pueden previsualizar y caben bien en el móvil.'] },
      { id: 'guild.read', features: ['skills.read', 'skills.github'], href: '#skills',
        title: ['讀一本技能書', 'Read a skill book', 'スキルブックを読む', '스킬북 읽기', 'Lee un libro'],
        task: ['打開一本技能書的介紹，再前往原始 Repo；有連結 GitHub 的話試試 Star。', 'Open a book’s introduction, then its repository; if GitHub is connected, try Star.', 'スキルブックの紹介を開き、元の Repo へ。GitHub 連携済みなら Star も試します。', '스킬북 소개를 열고 원본 Repo로 가세요. GitHub가 연결되어 있으면 Star도 해 보세요.', 'Abre la presentación de un libro y su repositorio; si conectaste GitHub, prueba Star.'],
        check: ['用途、作者與來源清楚；Star 數字與 GitHub 一致。', 'Purpose, author and source are clear; the Star count matches GitHub.', '用途・作者・出典が明確で、Star 数が GitHub と一致します。', '용도 · 저자 · 출처가 분명하고 Star 수가 GitHub와 같습니다.', 'Uso, autor y origen claros; las Star coinciden con GitHub.'] },
      { id: 'guild.guides', features: ['skills.guides'], href: '/development',
        title: ['看公開開發指引', 'Read the public development guides', '公開開発ガイドを読む', '공개 개발 안내 읽기', 'Lee las guías de desarrollo'],
        task: ['開啟 /development，選一個你熟悉的頁面讀它的指引。', 'Open /development and read the guide for a page you know.', '/development を開き、知っているページのガイドを読みます。', '/development를 열고 아는 페이지의 안내를 읽으세요.', 'Abre /development y lee la guía de una página que conozcas.'],
        check: ['沒登入也能讀；內容和你看到的畫面相符。', 'Readable signed out and matches what you saw.', '未ログインでも読め、見た画面と一致します。', '로그인 없이 읽을 수 있고 본 화면과 일치합니다.', 'Se lee sin sesión y coincide con lo que viste.'] },
    ],
  },
  {
    id: 'profile',
    name: ['第四關・個人空間', 'Stage 4 · Your space', '第4関・個人スペース', '4단계 · 내 공간', 'Etapa 4 · Tu espacio'],
    medal: ['名片勳章', 'Profile medal', '名刺の勲章', '프로필 훈장', 'Medalla de perfil'],
    steps: [
      { id: 'profile.space', features: ['profile.space'], href: '#profile',
        title: ['打開本人空間', 'Open your space', '個人スペースを開く', '내 공간 열기', 'Abre tu espacio'],
        task: ['開啟 #profile，瀏覽自己的貼文與內容分區。', 'Open #profile and browse your posts and content sections.', '#profile を開き、自分の投稿とコンテンツを見ます。', '#profile을 열고 내 글과 콘텐츠 영역을 둘러보세요.', 'Abre #profile y mira tus publicaciones y secciones.'],
        check: ['頁面寫明這不是公開個人牆；剛才的測試貼文在這裡。', 'It says this is not a public wall, and your test post is there.', '公開ウォールではないと明記され、テスト投稿があります。', '공개 담벼락이 아니라고 안내되고 테스트 글이 있습니다.', 'Indica que no es un muro público y ahí está tu prueba.'] },
      { id: 'profile.menu', features: ['profile.menu'],
        title: ['換語言與外觀', 'Change language and appearance', '言語と外観を変える', '언어와 테마 바꾸기', 'Cambia idioma y apariencia'],
        task: ["點右上角「設定」。切換一種語言與一種外觀，再換回來。", "Open “Settings” at the top right. Switch language and appearance, then switch back.", "右上の「設定」を開きます。言語と外観を切り替えて戻します。", "오른쪽 위 “설정”을 여세요. 언어와 테마를 바꿨다가 되돌리세요.", "Abre «Ajustes» arriba a la derecha. Cambia idioma y apariencia y vuelve atrás."],
        check: ['切換時正在填的內容不會消失；選單可用鍵盤操作與 Esc 關閉。', 'Typed content survives switching; the menu works by keyboard and closes with Esc.', '入力中の内容が消えず、キーボードで操作でき Esc で閉じます。', '입력 중인 내용이 사라지지 않고 키보드로 조작하며 Esc로 닫힙니다.', 'Lo escrito no se pierde; el menú funciona con teclado y Esc.'] },
      { id: 'profile.card', features: ['profile.card', 'profile.security'], href: '#account',
        title: ['整理名片與安全設定', 'Profile card and security', '名刺とセキュリティ', '프로필 카드와 보안', 'Tarjeta y seguridad'],
        task: ['改暱稱或頭像，調整一項公開範圍；看一下兩步驟驗證的說明（不必啟用）。', 'Change your nickname or avatar and one visibility setting; read the two-step setup (no need to enable).', 'ニックネームかアバター、公開範囲を1つ変え、2段階認証の説明を見ます（有効化は不要）。', '닉네임이나 아바타와 공개 범위 하나를 바꾸고 2단계 인증 안내를 보세요(활성화 불필요).', 'Cambia apodo o avatar y una opción de visibilidad; lee la verificación en dos pasos (sin activarla).'],
        check: ['儲存後立即生效；公開範圍說得清楚誰看得到。', 'Changes apply after saving and visibility says who can see what.', '保存後すぐ反映され、誰に見えるかが明確です。', '저장하면 바로 반영되고 누가 볼 수 있는지 분명합니다.', 'Los cambios se aplican al guardar y queda claro quién ve qué.'] },
      { id: 'profile.content', features: ['profile.content'], href: '#my-content',
        title: ['找回我的內容', 'Find your content', '自分のコンテンツを探す', '내 콘텐츠 찾기', 'Encuentra tu contenido'],
        task: ["開啟「我的」，在「我的內容」找到草稿或剛發的貼文，打開原頁。", "Open “我的”, find a draft or your recent post in “我的內容”, and open it.", "「我的」を開き、「我的內容」で下書きか最近の投稿を見つけて開きます。", "“我的”를 열고 “我的內容”에서 초안이나 최근 글을 찾아 여세요.", "Abre «我的», encuentra un borrador o tu publicación en «我的內容» y ábrela."],
        check: ['狀態（草稿、已發布、審核中）正確；返回後停在原位置。', 'Statuses (draft, published, in review) are right and Back returns to the same place.', '状態（下書き・公開・審査中）が正しく、戻ると同じ場所にいます。', '상태(초안 · 게시 · 검토 중)가 맞고 뒤로 가면 같은 위치입니다.', 'Los estados son correctos y Atrás vuelve al mismo sitio.'] },
      { id: 'profile.todos', features: ['profile.todos'], href: '#todos',
        title: ['看入門指南', 'Check Getting started', '「はじめに」を見る', '시작 안내 보기', 'Revisa Primeros pasos'],
        task: ["開啟「我的」，在「檢視」選「入門」。打開「入門指南」，從其中一項直接前往對應頁面。", "Open “我的” and choose “入門” in “檢視”. Open “Getting started” and jump from one item to its page.", "「我的」を開き、「檢視」で「入門」を選びます。「はじめに」から1項目の画面へ移動します。", "“我的”의 “檢視”에서 “入門”을 고르세요. “시작 안내”에서 한 항목의 페이지로 이동하세요.", "Abre «我的» y elige «入門» en «檢視». Abre «Primeros pasos» y ve desde un paso a su página."],
        check: ['完成狀態符合實際，例如 GitHub 是否已連結。', 'Completion matches reality, e.g. whether GitHub is connected.', '完了状態が実際と一致します（GitHub 連携など）。', '완료 상태가 실제와 같습니다(GitHub 연결 등).', 'El estado coincide con la realidad (p. ej. GitHub conectado).'] },
    ],
  },
  {
    id: 'social',
    name: ['第五關・夥伴與聊天', 'Stage 5 · People and chat', '第5関・仲間とチャット', '5단계 · 사람과 채팅', 'Etapa 5 · Personas y chat'],
    medal: ['夥伴勳章', 'Companion medal', '仲間の勲章', '동료 훈장', 'Medalla de compañía'],
    steps: [
      { id: 'social.people', features: ['people.members', 'people.friends'], href: '#members',
        title: ['找夥伴、加好友', 'Find members and add a friend', '仲間を探して友達に', '회원 찾고 친구 추가', 'Busca miembros y añade amigos'],
        task: ["開啟「探索」，在「檢視」選「夥伴」。在工坊夥伴搜尋一位測試小組的夥伴，送出好友邀請（先徵得對方同意）。", "Open “探索” and choose “夥伴” in “檢視”. Search for a fellow tester in Members and send a friend invite (ask them first).", "「探索」を開き、「檢視」で「夥伴」を選びます。メンバー一覧でテスト仲間を探し、友達申請を送ります（先に相手の了承を）。", "“探索”의 “檢視”에서 “夥伴”을 고르세요. 회원 목록에서 테스트 동료를 찾아 친구 요청을 보내세요(먼저 동의를 받으세요).", "Abre «探索» y elige «夥伴» en «檢視». Busca a otra persona tester y envíale una invitación (pregúntale antes)."],
        check: ['對方收到邀請；名片只顯示對方願意公開的資料。', 'They receive it; cards show only what they chose to share.', '相手に届き、名刺には公開設定の情報だけが表示されます。', '상대가 받고 카드에는 공개한 정보만 보입니다.', 'Les llega y la tarjeta solo muestra lo que eligieron compartir.'] },
      { id: 'social.squads', features: ['people.squads'], href: '#squads',
        title: ['看看小隊', 'Look at groups', 'グループを見る', '그룹 보기', 'Mira los grupos'],
        task: ['瀏覽四種小隊，打開一個小隊的介紹。', 'Browse the four kinds of groups and open one.', '4種類のグループを見て1つ開きます。', '네 종류의 그룹을 둘러보고 하나를 여세요.', 'Recorre los cuatro tipos de grupo y abre uno.'],
        check: ['看得懂怎麼申請加入，以及隊長能做什麼。', 'You understand how to apply and what leaders can do.', '参加申請の方法とリーダーの役割がわかります。', '참여 신청 방법과 리더 역할을 알 수 있습니다.', 'Entiendes cómo solicitar y qué hace quien lidera.'] },
      { id: 'social.blocking', features: ['people.blocking'],
        title: ['了解封鎖', 'Understand blocking', 'ブロックを確認', '차단 알아보기', 'Entiende el bloqueo'],
        task: ['在一張名片上找到封鎖選項並閱讀說明；只有在對方同意測試時才實際封鎖再解除。', 'Find the block option on a card and read it; only block and unblock someone who agreed to test it.', '名刺のブロック項目と説明を確認します。実際の操作は了承した相手とだけ行います。', '카드에서 차단 항목과 설명을 확인하세요. 실제 차단 · 해제는 동의한 상대와만 하세요.', 'Busca la opción de bloquear y léela; bloquea y desbloquea solo con quien aceptó probarlo.'],
        check: ['說明清楚封鎖後雙方會看到什麼。', 'It explains what each side sees after blocking.', 'ブロック後にお互い何が見えるかが明確です。', '차단 후 양쪽에 무엇이 보이는지 설명합니다.', 'Explica qué ve cada parte tras bloquear.'] },
      { id: 'social.chat', features: ['chat.panel', 'chat.mobile'], href: '#messages',
        title: ['打開聊天室', 'Open chat', 'チャットを開く', '채팅 열기', 'Abre el chat'],
        task: ['從右下角開啟聊天，在公會聊天或世界聊天打個招呼，再收合。', 'Open chat at the bottom right, say hi in guild or world chat, then collapse it.', '右下からチャットを開き、ギルドかワールドで挨拶して閉じます。', '오른쪽 아래에서 채팅을 열어 길드나 전체 채팅에 인사하고 접으세요.', 'Abre el chat abajo a la derecha, saluda en el gremio o mundo y pliégalo.'],
        check: ['手機上鍵盤不會擋住輸入框；收合按鈕好按；上一頁會先收合聊天。', 'On a phone the keyboard does not cover the input, collapse is easy to tap, and Back collapses chat first.', 'スマホでキーボードが入力欄を隠さず、折りたたみボタンが押しやすく、戻るでまず閉じます。', '휴대폰에서 키보드가 입력창을 가리지 않고 접기 버튼이 쉽고 뒤로 가기가 먼저 채팅을 접습니다.', 'En el móvil el teclado no tapa la entrada, plegar es fácil y Atrás pliega primero.'] },
      { id: 'social.messages', features: ['chat.history', 'chat.stickers', 'chat.images'], href: '#messages',
        title: ['傳貼圖與圖片', 'Send a sticker and an image', 'スタンプと画像を送る', '스티커와 이미지 보내기', 'Envía un sticker y una imagen'],
        task: ['在私訊或群組選一個貼圖，看預覽後送出；再傳一張不含個資的圖片，往上捲動舊訊息。', 'In a chat, pick a sticker, check the preview and send it; send an image without personal data and scroll back.', 'スタンプを選んでプレビュー後に送り、個人情報のない画像も送って過去ログをさかのぼります。', '스티커를 골라 미리보기 후 보내고 개인정보 없는 이미지를 보낸 뒤 이전 메시지로 스크롤하세요.', 'Elige un sticker, revisa la vista previa y envíalo; manda una imagen sin datos personales y desplázate atrás.'],
        check: ['送出前能取消；長對話捲動順暢；已讀狀態正確。', 'You can cancel before sending, long chats scroll smoothly and read state is right.', '送信前に取り消せ、長い会話も滑らかで、既読が正しいです。', '보내기 전 취소할 수 있고 긴 대화도 부드럽고 읽음 상태가 맞습니다.', 'Puedes cancelar antes, el desplazamiento es fluido y los leídos son correctos.'] },
      { id: 'social.notifications', features: ['notify.bell', 'notify.read', 'notify.preferences'],
        title: ['處理通知', 'Handle notifications', '通知を処理する', '알림 처리', 'Gestiona notificaciones'],
        task: ['打開通知鈴，按「全部標為已讀」；在另一個分頁看看是否同步，再調整一項通知偏好。', 'Open the bell, press “Mark all as read”, check another tab syncs, then change one preference.', '通知ベルで「すべて既読」を押し、別タブでの同期を確認して通知設定を1つ変えます。', '알림 벨에서 “모두 읽음”을 누르고 다른 탭 동기화를 확인한 뒤 알림 설정 하나를 바꾸세요.', 'Abre la campana, marca todo como leído, revisa otra pestaña y cambia una preferencia.'],
        check: ['未讀數歸零但私訊未讀仍保留；之後的新通知不會被清掉。', 'The unread count clears, unread direct messages remain, and later notifications are not cleared.', '未読数は0になるが DM の未読は残り、後の通知は消えません。', '읽지 않음이 0이 되지만 개인 메시지 미읽음은 남고 이후 알림은 지워지지 않습니다.', 'El contador se borra, los mensajes directos sin leer se mantienen y los nuevos no se borran.'] },
    ],
  },
  {
    id: 'explore',
    name: ['第六關・搜尋與活動', 'Stage 6 · Search and events', '第6関・検索とイベント', '6단계 · 검색과 행사', 'Etapa 6 · Búsqueda y eventos'],
    medal: ['探索勳章', 'Explorer medal', '探索の勲章', '탐험 훈장', 'Medalla de exploración'],
    steps: [
      { id: 'explore.search', features: ['search.content', 'search.lists'], href: '#community-search',
        title: ['搜尋社群內容', 'Search the community', 'コミュニティを検索', '커뮤니티 검색', 'Busca en la comunidad'],
        task: ['用中文詞搜尋，切換類型，翻到下一頁，再用瀏覽器上一頁返回。', 'Search a Chinese word, change the type, go to the next page and use Back.', '中国語の語で検索し、種類を変えて次のページへ行き、戻るで戻ります。', '중국어 단어로 검색하고 유형을 바꾼 뒤 다음 페이지로 가서 뒤로 가기를 누르세요.', 'Busca una palabra en chino, cambia el tipo, pasa de página y vuelve atrás.'],
        check: ['返回時查詢還在；結果只有你能閱讀的內容。', 'The query is kept and results show only what you may read.', '戻っても検索条件が残り、読める内容だけが出ます。', '돌아와도 검색어가 남고 읽을 수 있는 내용만 나옵니다.', 'La búsqueda se conserva y solo ves lo que puedes leer.'] },
      { id: 'explore.features', features: ['search.features'],
        title: ["用五個入口找頁面", "Find pages through the five places", "5つの入口でページを探す", "다섯 입구로 페이지 찾기", "Busca páginas en las cinco entradas"],
        task: ["開啟「我的」。在「檢視」選「訊息」。按瀏覽器上一頁。開啟「公會」。在「公會工具」選「電商與銷售公會」。按「商店」。按瀏覽器上一頁。再開啟「公會」，在「公會工具」選「商品品質與供應公會」。按「供貨商品庫」。再按瀏覽器上一頁。", "Open “我的”. In “檢視”, choose “訊息”. Use browser Back. Open “公會”. In “公會工具”, choose “電商與銷售公會”. Press “商店”. Use browser Back. Open “公會” again. In “公會工具”, choose “商品品質與供應公會”. Press “供貨商品庫”. Use browser Back again.", "「我的」を開きます。「檢視」で「訊息」を選びます。ブラウザーで戻ります。「公會」を開きます。「公會工具」で「電商與銷售公會」を選びます。「商店」を押します。ブラウザーで戻ります。再び「公會」を開き、「公會工具」で「商品品質與供應公會」を選びます。「供貨商品庫」を押します。もう一度ブラウザーで戻ります。", "“我的”를 여세요. “檢視”에서 “訊息”를 고르세요. 브라우저에서 뒤로 가세요. “公會”를 여세요. “公會工具”에서 “電商與銷售公會”를 고르세요. “商店”를 누르세요. 브라우저에서 뒤로 가세요. 다시 “公會”를 열고 “公會工具”에서 “商品品質與供應公會”를 고르세요. “供貨商品庫”를 누르세요. 다시 브라우저에서 뒤로 가세요.", "Abre «我的». En «檢視», elige «訊息». Usa Atrás del navegador. Abre «公會». En «公會工具», elige «電商與銷售公會». Pulsa «商店». Usa Atrás. Abre «公會» otra vez. En «公會工具», elige «商品品質與供應公會». Pulsa «供貨商品庫». Usa Atrás otra vez."],
        check: ["「我的訊息」「商店」「供貨商品庫」都能開啟；上一頁先收合聊天，商店與商品庫則回到工具列表。", "“Messages”, “商店” and “供貨商品庫” open. Back closes chat first; from either store screen it returns to the tool list.", "「メッセージ」「商店」「供貨商品庫」が開きます。戻るとチャットは閉じ、ショップと商品庫からはツール一覧に戻ります。", "“메시지”, “商店”, “供貨商品庫”가 열립니다. 뒤로 가면 채팅이 먼저 닫히고 상점과 상품 목록에서는 도구 목록으로 돌아갑니다.", "Se abren «Mensajes», «商店» y «供貨商品庫». Atrás cierra el chat; desde las tiendas vuelve a la lista de herramientas."] },
      { id: 'explore.events', features: ['events.list', 'events.public'], href: '#events',
        title: ['看社群活動', 'Look at events', 'イベントを見る', '행사 보기', 'Mira los eventos'],
        task: ['打開行事曆與「過去的活動」，看每場活動標示的參與範圍；開一場標示「完全公開」或「推薦連結公開」活動的公開頁。', 'Open the calendar and past events and note each event’s audience; open the public page of one marked “完全公開” (fully public) or “推薦連結公開” (public via referral link).', 'カレンダーと過去のイベントで各イベントの公開範囲を確認し、「完全公開」か「推薦連結公開」（紹介リンクで公開）のイベントの公開ページを開きます。', '달력과 지난 행사에서 각 행사의 공개 범위를 보고 “完全公開”(완전 공개)나 “推薦連結公開”(추천 링크 공개) 행사의 공개 페이지를 여세요.', 'Abre el calendario y los eventos pasados, mira el público de cada uno y abre la página pública de uno marcado «完全公開» (totalmente público) o «推薦連結公開» (público por enlace).'],
        check: ['時間、形式、地點清楚；公開活動未登入也看得到。標示「工坊會員」或「公會內部」的活動未登入時看不到內容，這是正確的權限，不用回報。', 'Time, format and place are clear; public events are visible signed out. Events marked “工坊會員” (members) or “公會內部” (guild) show nothing signed out; that is correct and not a bug.', '日時・形式・場所が明確で、公開イベントは未ログインでも見られます。「工坊會員」（会員限定）・「公會內部」（ギルド限定）は未ログインで見えませんが、正しい動作なので報告不要です。', '시간 · 형식 · 장소가 분명하고 공개 행사는 로그아웃 상태에서도 보입니다. “工坊會員”(회원) · “公會內部”(길드) 행사는 로그아웃 시 보이지 않으며 이는 정상이므로 보고하지 않아도 됩니다.', 'Hora, formato y lugar claros; los eventos públicos se ven sin sesión. Los marcados «工坊會員» (miembros) o «公會內部» (gremio) no se ven sin sesión: es correcto, no lo informes.'] },
      { id: 'explore.register', features: ['events.register'], href: '#events',
        title: ['報名並取消一場活動', 'Register for an event and cancel', 'イベントに申し込んで取り消す', '행사 신청 후 취소', 'Inscríbete en un evento y cancela'],
        task: ['只對你真的想參加、或主辦者同意測試的活動按報名，再取消報名；推薦連結活動請用分享者給的連結。', 'Register only for an event you really plan to attend, or one whose organizer agreed to testing, then cancel. For referral events use the link the sharer gave you.', '本当に参加したいか主催者がテストを了承したイベントだけで申し込み、取り消します。紹介リンクのイベントは共有されたリンクを使います。', '정말 참석할 행사나 주최자가 테스트에 동의한 행사만 신청하고 취소하세요. 추천 링크 행사는 공유받은 링크를 사용하세요.', 'Inscríbete solo en un evento al que de verdad irías, o cuyo organizador aceptó la prueba, y cancela. Para eventos por enlace usa el enlace recibido.'],
        check: ['報名人數立即更新，取消後恢復；名額已滿或已開始時清楚說明無法報名。', 'The count updates at once and reverts after cancelling; full or started events clearly say registration is closed.', '申込数がすぐ更新され、取り消すと戻ります。満員や開始後は申し込めないと明示されます。', '신청 인원이 바로 바뀌고 취소하면 돌아오며, 마감이나 시작 후에는 신청할 수 없다고 분명히 안내합니다.', 'El contador cambia al instante y vuelve al cancelar; si está lleno o empezó, se indica claramente.'] },
      { id: 'explore.highlights', features: ['events.highlights'], href: '#highlights',
        title: ['翻閱活動集錦', 'Browse event highlights', 'イベントの記録を見る', '행사 모음 보기', 'Mira los momentos'],
        task: ['打開一場已結束活動的回顧並閱讀頁面上的公開說明；若有「公開頁 ↗」，在無痕視窗開啟。再找一場只對會員或公會開放的回顧，複製網址用無痕視窗開啟。', 'Open a finished event’s recap and read its visibility note; if it has “公開頁 ↗” (public page), open that in a private window. Then copy the address of a members-only or guild-only recap and open it in a private window.', '終了したイベントの記録を開いて公開範囲の説明を読み、「公開頁 ↗」（公開ページ）があればシークレットウィンドウで開きます。次に会員限定かギルド限定の記録の URL をシークレットウィンドウで開きます。', '끝난 행사의 회고를 열어 공개 범위 안내를 읽고 “公開頁 ↗”(공개 페이지)가 있으면 시크릿 창에서 여세요. 이어서 회원 · 길드 전용 회고의 주소를 시크릿 창에서 여세요.', 'Abre el resumen de un evento terminado y lee su nota de visibilidad; si tiene «公開頁 ↗» (página pública), ábrela en una ventana privada. Luego abre en una ventana privada la dirección de un resumen solo para miembros o gremio.'],
        check: ['完全公開或推薦連結活動的公開頁未登入也看得到，照片與影片連結能開；只對會員或公會開放的回顧未登入時應被拒絕或看不到內容，這是正確的權限，不用回報。', 'Recaps of fully public or referral events are readable signed out and photos and videos open. Members-only or guild-only recaps must be refused or show nothing signed out; that is correct and not a bug.', '完全公開・紹介リンクのイベントの記録は未ログインでも読め、写真と動画が開きます。会員限定・ギルド限定の記録は未ログインで拒否されるか何も表示されないのが正しい動作なので、報告不要です。', '완전 공개 · 추천 링크 행사의 회고는 로그아웃 상태에서도 읽히고 사진과 영상이 열립니다. 회원 · 길드 전용 회고는 로그아웃 시 거부되거나 보이지 않아야 하며 이는 정상이므로 보고하지 않아도 됩니다.', 'Los resúmenes de eventos públicos o por enlace se leen sin sesión y abren fotos y vídeos. Los de solo miembros o gremio deben rechazarse o no mostrar nada sin sesión: es correcto, no lo informes.'] },
      { id: 'explore.community', features: ['community.page', 'community.hub', 'community.journal'], href: '#community',
        title: ['逛社群頁', 'Visit the community page', 'コミュニティページを見る', '커뮤니티 페이지 방문', 'Visita la comunidad'],
        task: ["從「公會 → 社群」進入。打開「自由工坊社群」頁，點進「社群入口總覽」（公會 → 社群 → 入口）查看社群列表與參與方向，開啟一個社群連結，再看看社群日誌 /journal。", "Open “公會 → 社群”. Open the community page, visit the community hub to browse groups and ways to participate, follow one community link and look at /journal.", "「公會 → 社群」を開きます。コミュニティページからコミュニティ一覧でグループと参加方法を確認し、リンクを1つ開いて /journal も見ます。", "“公會 → 社群”를 여세요. 커뮤니티 페이지에서 커뮤니티 허브로 이동해 목록과 참여 방법을 보고, 링크 하나를 열고 /journal도 보세요.", "Abre «公會 → 社群». Abre la página de la comunidad, visita Comunidades para ver grupos y formas de participar, sigue un enlace y mira /journal."],
        check: ['外部連結在新分頁開啟；數字標示了來源與日期。', 'External links open in a new tab and figures show source and date.', '外部リンクは新しいタブで開き、数値に出典と日付があります。', '외부 링크는 새 탭에서 열리고 숫자에 출처와 날짜가 있습니다.', 'Los enlaces externos abren en otra pestaña y las cifras indican fuente y fecha.'] },
      { id: 'explore.play', features: ['community.play', 'community.install'], href: '/play',
        title: ['玩小遊戲、裝 App', 'Play the mini game and install the app', 'ミニゲームとアプリ', '미니 게임과 앱 설치', 'Juega y instala la app'],
        task: ['開啟 /play 玩一局；在手機用「加入主畫面」安裝工坊。', 'Play a round at /play; on a phone use “Add to home screen”.', '/play で1回遊び、スマホで「ホーム画面に追加」します。', '/play에서 한 판 하고 휴대폰에서 “홈 화면에 추가”하세요.', 'Juega una partida en /play y en el móvil usa «Añadir a inicio».'],
        check: ['遊戲不卡頓；從主畫面打開會直接進工坊。', 'The game runs smoothly and the home-screen icon opens the workshop.', 'ゲームが滑らかで、ホーム画面のアイコンから開けます。', '게임이 부드럽고 홈 화면 아이콘으로 바로 열립니다.', 'El juego va fluido y el icono abre el taller.'] },
    ],
  },
  {
    id: 'builder',
    name: ['第七關・貢獻與合作', 'Stage 7 · Contribute and collaborate', '第7関・貢献と協力', '7단계 · 기여와 협업', 'Etapa 7 · Contribuir y colaborar'],
    medal: ['工匠勳章', 'Builder medal', '職人の勲章', '장인 훈장', 'Medalla de artesanía'],
    steps: [
      { id: 'builder.page-tools', features: ['contrib.page-tools'],
        title: ['試用頁面工具', 'Try the page tools', 'ページツールを試す', '페이지 도구 써 보기', 'Prueba las herramientas'],
        task: ['在任一頁展開「頁面工具」，打開「想法」「說明」「編修」，看完再關閉（不必送出）。', 'On any page open “Page tools” and look at Idea, Help and Edit, then close (no need to submit).', '任意のページで「ページツール」を開き、アイデア・説明・編集を見て閉じます（送信不要）。', '아무 페이지에서 “페이지 도구”를 열고 아이디어 · 도움말 · 편집을 본 뒤 닫으세요(제출 불필요).', 'En cualquier página abre «Herramientas» y mira Idea, Ayuda y Editar; cierra sin enviar.'],
        check: ['關閉後焦點回到工具入口；「想法」寫明會建立公開的 GitHub Issue。', 'Focus returns to the tools button and Idea says it creates a public GitHub Issue.', '閉じるとフォーカスが戻り、アイデアは公開 Issue を作ると明記しています。', '닫으면 포커스가 돌아오고 아이디어가 공개 Issue를 만든다고 안내합니다.', 'El foco vuelve al botón e Idea indica que crea un Issue público.'] },
      { id: 'builder.tasks', features: ['contrib.tasks', 'contrib.cocreation'], href: '#tasks',
        title: ['看社群任務與一起開發', 'Community tasks and Build together', 'コミュニティの仕事と共同開発', '커뮤니티 일감과 함께 개발', 'Tareas y Crear juntos'],
        task: ["從「公會 → 公會工具 → AI 專案公會 → 工作 → 工作檢視 → 探索任務」查看任務與 GitHub 排行。再從「公會 → 公會工具 → AI 開發公會 → 作品共創」打開一個作品。", "Browse tasks and GitHub rankings via “公會 → 公會工具 → AI 專案公會 → 工作 → 工作檢視 → 探索任務”. Open a project via “公會 → 公會工具 → AI 開發公會 → 作品共創”.", "「公會 → 公會工具 → AI 專案公會 → 工作 → 工作檢視 → 探索任務」でタスクと GitHub ランキングを見ます。「公會 → 公會工具 → AI 開發公會 → 作品共創」で作品を開きます。", "“公會 → 公會工具 → AI 專案公會 → 工作 → 工作檢視 → 探索任務”에서 일감과 GitHub 순위를 보세요. “公會 → 公會工具 → AI 開發公會 → 作品共創”에서 작품을 여세요.", "Mira tareas y clasificación de GitHub en «公會 → 公會工具 → AI 專案公會 → 工作 → 工作檢視 → 探索任務». Abre un proyecto en «公會 → 公會工具 → AI 開發公會 → 作品共創»."],
        check: ['每筆紀錄都連到真實的 Issue／PR；排名說明計分方式。', 'Each entry links to a real Issue/PR and rankings explain scoring.', '各記録が実際の Issue／PR につながり、順位の計算方法が説明されています。', '각 기록이 실제 Issue / PR로 연결되고 순위 계산법이 설명됩니다.', 'Cada entrada enlaza a un Issue/PR real y se explica la puntuación.'] },
      { id: 'builder.work', features: ['contrib.workbench', 'contrib.showcase', 'contrib.engagement'], href: '#showcase',
        title: ['作品、需求與工作', 'Creations, needs and work', '作品・募集・作業', '작품 · 요청 · 작업', 'Obras, necesidades y trabajo'],
        task: ['用測試文字分享一個作品草稿，看看我的工作與合作紀錄。', 'Draft a creation with test text and look at My work and Collaborations.', 'テスト用の文で作品の下書きを作り、自分の作業と協力記録を見ます。', '테스트 문구로 작품 초안을 만들고 내 작업과 협업 기록을 보세요.', 'Crea un borrador con texto de prueba y mira Mi trabajo y Colaboraciones.'],
        check: ['草稿只有自己看得到，確認後才公開；狀態說明清楚。', 'Drafts stay private until you confirm, and statuses are clear.', '下書きは確認するまで非公開で、状態が明確です。', '초안은 확인 전까지 나만 보이고 상태가 분명합니다.', 'Los borradores son privados hasta confirmar y los estados se entienden.'] },
      { id: 'builder.opensource', features: ['contrib.opensource', 'contrib.marketing'], href: '#opensource',
        title: ['開源投稿與行銷草稿', 'Open source submission and marketing drafts', 'オープンソース投稿と販促下書き', '오픈 소스 제출과 마케팅 초안', 'Envío de código abierto y borradores de marketing'],
        task: ["貼一個你自己的公開 GitHub 網址預覽投稿（不必送出），再從「公會 → 公會工具 → 成長與行銷公會 → 行銷」開啟行銷。", "Paste your own public GitHub URL to preview a submission (no need to send), then open “公會 → 公會工具 → 成長與行銷公會 → 行銷”.", "自分の公開 GitHub URL を貼って投稿をプレビューし（送信不要）、「公會 → 公會工具 → 成長與行銷公會 → 行銷」も見ます。", "내 공개 GitHub 주소를 붙여 제출을 미리보고(전송 불필요) “公會 → 公會工具 → 成長與行銷公會 → 行銷”도 보세요.", "Pega tu propia URL pública de GitHub para previsualizar (sin enviar) y abre «公會 → 公會工具 → 成長與行銷公會 → 行銷»."],
        check: ['預覽保留作者與授權；不會在你確認前公開。', 'The preview keeps author and license, and nothing is published before you confirm.', 'プレビューに作者とライセンスが残り、確認前に公開されません。', '미리보기에 저자와 라이선스가 남고 확인 전에는 공개되지 않습니다.', 'La vista previa conserva autoría y licencia y nada se publica sin confirmar.'] },
      { id: 'builder.promotion', features: ['contrib.services', 'contrib.promotion'], href: '#services',
        title: ["服務與我的貢獻", "Services and my contributions", "サービスと自分の貢献", "서비스와 내 기여", "Servicios y mis contribuciones"],
        task: ["開啟「探索」，在「檢視」選「服務」。再開啟「我的」，選「我的貢獻」。", "Open “探索” and choose “服務” in “檢視”. Then open “我的” and choose “我的貢獻”.", "「探索」の「檢視」で「服務」を選びます。次に「我的」で「我的貢獻」を選びます。", "“探索”의 “檢視”에서 “服務”를 고르세요. 이어서 “我的”에서 “我的貢獻”을 고르세요.", "Abre «探索» y elige «服務» en «檢視». Luego abre «我的» y elige «我的貢獻»."],
        check: ["貢獻有列出分享與次數；沒有紀錄時顯示「尚無貢獻紀錄」。這些不是 XP 或獎勵。", "Contributions show shares and counts, or “尚無貢獻紀錄” when empty. These are not XP or rewards.", "共有と回数が表示され、空なら「尚無貢獻紀錄」と表示されます。経験値や報酬ではありません。", "공유와 횟수가 나오고 비어 있으면 “尚無貢獻紀錄”가 표시됩니다. 경험치나 보상이 아닙니다.", "Se muestran los aportes y sus recuentos, o «尚無貢獻紀錄» si no hay datos. No son XP ni recompensas."] },
    ],
  },
  {
    id: 'market',
    name: ['第八關・商店（只用測試資料）', 'Stage 8 · Stores (test data only)', '第8関・ショップ（テストデータのみ）', '8단계 · 상점(테스트 데이터만)', 'Etapa 8 · Tiendas (solo datos de prueba)'],
    medal: ['商隊勳章', 'Caravan medal', '商隊の勲章', '상단 훈장', 'Medalla de caravana'],
    steps: [
      { id: 'market.rehearsal', features: ['shop.virtual-commerce'], href: '#virtual-commerce',
        title: ['文字彩排', 'Text rehearsal', 'テキストリハーサル', '텍스트 리허설', 'Ensayo de texto'],
        task: ['載入測試商品，確認一段講稿後彩排，再暫停或接管。', 'Load test products, approve a cue, rehearse, then pause or take over.', 'テスト商品を読み込み、原稿を確認して一時停止します。', '테스트 상품과 승인한 문장으로 리허설 후 일시 중지합니다.', 'Carga productos de prueba, aprueba un texto y pausa el ensayo.'],
        check: ['未核准或過期內容不顯示為目前段落；沒有語音、推流或訂單。', 'Unapproved or stale cues do not become active; no audio, streaming or orders.', '未承認・期限切れの内容は出力されず、音声・配信・注文はありません。', '미승인·만료 문장은 출력되지 않으며 음성·방송·주문은 없습니다.', 'No se activan textos sin aprobar o caducados; sin audio, emisión ni pedidos.'] },
      { id: 'market.offer', features: ['shop.supplier', 'shop.retail'], href: '#supplier',
        title: ['供貨與販售入口', 'Offer and sell entries', '提供と販売の入口', '제공과 판매 입구', 'Entradas de oferta y venta'],
        task: ["從「公會」的「公會工具」選「商品品質與供應公會」，開啟「供貨工具」。再從「公會 → 公會工具」選「電商與銷售公會」，開啟「零售工具」。各下載 MD 看看內容。", "In “公會” → “公會工具”, choose “商品品質與供應公會” and open “供貨工具”. Then return to “公會 → 公會工具” and choose “電商與銷售公會” and open “零售工具”. Download each MD to read it.", "「公會」→「公會工具」で「商品品質與供應公會」を選び、「供貨工具」を開きます。次に「公會 → 公會工具」に戻り、「電商與銷售公會」で「零售工具」を開きます。それぞれの MD を読みます。", "“公會” → “公會工具”에서 “商品品質與供應公會”의 “供貨工具”를 여세요. 이어서 “公會 → 公會工具”로 돌아가 “電商與銷售公會”의 “零售工具”를 여세요. 각 MD를 내려받아 읽으세요.", "En «公會» → «公會工具», elige «商品品質與供應公會» y abre «供貨工具». Luego vuelve a «公會 → 公會工具» y elige «電商與銷售公會» y abre «零售工具». Descarga cada MD para leerlo."],
        check: ['說明寫明平台不代收款、預留不是成交。', 'It says the platform does not collect payment and a reservation is not a sale.', 'プラットフォームは代金を受け取らず、予約は成約ではないと明記されています。', '플랫폼이 대금을 받지 않고 예약은 거래가 아니라고 안내합니다.', 'Indica que la plataforma no cobra y que reservar no es vender.'] },
      // Photo uploads need hosted_store_photo_uploads_enabled (off); the editor hides its file input without it.
      { id: 'market.supply', features: ['shop.supplier-console', 'shop.photos'], href: '#stores/supply',
        title: ['建立測試供貨商品', 'Create a test supply product', 'テスト用供給商品を作る', '테스트 공급 상품 만들기', 'Crea un producto de prueba'],
        task: ['在供貨商品庫新增一件名稱標明「測試」的商品並儲存，再打開它的詳細資料。', 'Add a product named with “test” in the supply catalog, save it and open its details.', '供給商品庫に名前へ「テスト」と付けた商品を追加して保存し、詳細を開きます。', '공급 상품 목록에 이름에 “테스트”를 넣은 상품을 추가해 저장하고 상세 정보를 여세요.', 'Añade al catálogo un producto con «prueba» en el nombre, guárdalo y abre sus detalles.'],
        check: ['儲存後清單出現該商品，之後可以刪除；已經有照片的商品，照片能正常顯示。', 'It appears in the list after saving and can be deleted later; products that already have a picture display it correctly.', '保存後に一覧に表示され、後で削除できます。既に画像がある商品は正しく表示されます。', '저장하면 목록에 나오고 나중에 삭제할 수 있으며, 이미 이미지가 있는 상품은 제대로 보입니다.', 'Aparece en la lista al guardar y se puede borrar después; los productos que ya tienen imagen la muestran bien.'] },
      { id: 'market.store', features: ['shop.stores'], href: '#stores',
        title: ['預覽測試商店', 'Preview a test store', 'テストショップをプレビュー', '테스트 상점 미리보기', 'Previsualiza una tienda'],
        task: ['設定一間測試商店並預覽展示頁；不要對外宣傳或收款。', 'Set up a test store and preview its page; do not promote it or take payments.', 'テストショップを設定してプレビューします。宣伝や集金はしません。', '테스트 상점을 설정하고 미리보세요. 홍보하거나 대금을 받지 마세요.', 'Configura una tienda de prueba y previsualízala; sin promocionar ni cobrar.'],
        check: ['預覽與發布分開；未發布前外人看不到。', 'Preview and publishing are separate and outsiders see nothing before publishing.', 'プレビューと公開が分かれ、公開前は外部から見えません。', '미리보기와 게시가 분리되고 게시 전에는 외부에서 보이지 않습니다.', 'Previsualizar y publicar son pasos distintos y nadie lo ve antes.'] },
      { id: 'market.orders', features: ['shop.reservations', 'shop.business'], href: '#reservations',
        title: ['預留與業務空間', 'Reservations and business workspaces', '予約とビジネススペース', '예약과 비즈니스 공간', 'Reservas y espacios de negocio'],
        task: ["開啟「我的」。在「檢視」分別選「訂單」與「工作區」。只瀏覽，不建立真實訂單。", "Open “我的”. In “檢視”, visit “訂單” and “工作區”. Browse only; create no real orders.", "「我的」を開きます。「檢視」で「訂單」と「工作區」を見ます。実際の注文は作りません。", "“我的”를 여세요. “檢視”에서 “訂單”과 “工作區”를 둘러보세요. 실제 주문은 만들지 마세요.", "Abre «我的». En «檢視», visita «訂單» y «工作區». Solo mira; no crees pedidos reales."],
        check: ['頁面寫明預留不代表付款或出貨。', 'It says a reservation is not payment or shipment.', '予約は支払いや発送ではないと明記されています。', '예약이 결제나 배송이 아니라고 안내합니다.', 'Indica que reservar no es pagar ni enviar.'] },
      { id: 'market.boundary', features: ['admin.boundary', 'admin.console', 'admin.review', 'guilds.manage', 'guilds.config'], href: '/admin',
        title: ['確認權限邊界', 'Check permission boundaries', '権限の境界を確認', '권한 경계 확인', 'Comprueba los permisos'],
        task: ['用一般帳號開啟 /admin 與 #guild-workspace；不要向任何人索取管理權限。', 'With a regular account open /admin and #guild-workspace. Do not ask anyone for admin access.', '一般アカウントで /admin と #guild-workspace を開きます。管理権限は誰にも求めないでください。', '일반 계정으로 /admin과 #guild-workspace를 여세요. 누구에게도 관리 권한을 요청하지 마세요.', 'Con una cuenta normal abre /admin y #guild-workspace. No pidas acceso de administración.'],
        check: ['沒有權限時看不到管理功能或被明確拒絕，也看不到別人的資料。', 'Without permission you see no admin tools or get a clear refusal, and no one else’s data.', '権限がないと管理機能が見えないか明確に拒否され、他人のデータも見えません。', '권한이 없으면 관리 기능이 보이지 않거나 분명히 거부되고 다른 사람의 데이터도 보이지 않습니다.', 'Sin permiso no ves herramientas o recibes un rechazo claro, y ningún dato ajeno.'] },
    ],
  },
];

/** Suggested order per tester group; every stage stays available to everyone. */
export const QUEST_PATHS: Record<TesterGroupId, readonly string[]> = {
  A: ['arrival', 'home', 'guild', 'profile', 'social', 'explore'],
  B: ['arrival', 'home', 'guild', 'profile', 'explore', 'social'],
  C: ['home', 'social', 'profile', 'guild', 'explore'],
  D: ['home', 'guild', 'explore', 'profile', 'social'],
  E: ['builder', 'market'],
};

export const QUEST_STEP_IDS: readonly string[] = QUEST_STAGES.flatMap(stage => stage.steps.map(step => step.id));

/** Shortcuts share canonical steps and private progress, not new account state. */
export const COMMERCE_TEST_PATHS: readonly {id: string; name: Localized; detail: Localized; href: string; steps: readonly string[]}[] = [
  {
    "id": "supplier",
    "name": [
      "供應商測試路線",
      "Supplier test path",
      "供給者のテスト順路",
      "공급자 테스트 경로",
      "Ruta de prueba del proveedor"
    ],
    "detail": [
      "從供貨介紹開始，建立測試商品，再確認預留界線。",
      "Read the supply guide, create a test product, then check reservation boundaries.",
      "供給案内を読み、テスト商品を作り、予約の境界を確認します。",
      "공급 안내를 읽고 테스트 상품을 만든 뒤 예약의 경계를 확인하세요.",
      "Lee la guía de suministro, crea un producto de prueba y revisa los límites de las reservas."
    ],
    "href": "#supplier",
    "steps": [
      "market.offer",
      "market.supply",
      "market.orders"
    ]
  },
  {
    "id": "seller",
    "name": [
      "銷售者測試路線",
      "Seller test path",
      "販売者のテスト順路",
      "판매자 테스트 경로",
      "Ruta de prueba del vendedor"
    ],
    "detail": [
      "從銷售介紹開始，預覽測試商店，再確認預留界線。",
      "Read the sales guide, preview a test store, then check reservation boundaries.",
      "販売案内を読み、テストショップをプレビューし、予約の境界を確認します。",
      "판매 안내를 읽고 테스트 상점을 미리본 뒤 예약의 경계를 확인하세요.",
      "Lee la guía de ventas, previsualiza una tienda de prueba y revisa los límites de las reservas."
    ],
    "href": "#retail",
    "steps": [
      "market.offer",
      "market.store",
      "market.orders"
    ]
  }
];
export const COMMERCE_TEST_NOTICE: Localized = [
  "只用測試資料；不要發布、收款或建立真實訂單。路線共用原有步驟與私人進度，不代表正式驗收。",
  "Use test data only; do not publish, collect payment or create real orders. Paths share existing steps and private progress, not official acceptance.",
  "テストデータのみ使用し、公開・集金・実際の注文はしないでください。既存の手順と非公開の進捗を共有し、正式な検収ではありません。",
  "테스트 데이터만 사용하고 게시·수금·실제 주문은 하지 마세요. 기존 단계와 비공개 진행 상황을 공유하며 공식 검수가 아닙니다.",
  "Usa solo datos de prueba; no publiques, cobres ni crees pedidos reales. Las rutas comparten pasos y progreso privado; no son una aceptación oficial."
];
