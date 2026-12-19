# Cloudflareに思い出の品保存を追加する

この作業フォルダーには画面 (`index.html`) とWorker用コード (`worker-memory-routes.js`) があります。実際に動いているWorkerはCloudflare上にあるため、以下のSQLとJavaScriptをCloudflareにも反映してください。

## 1. D1にテーブルを作成する

1. Cloudflareで **Workers & Pages → D1** を開きます。
2. `trpg-character-app-api` が使っているデータベースを選びます。どれか分からない場合は、Workerの **Settings → Bindings** で、変数名が `DB` のD1データベースを確認します。
3. データベースの **Console** を開き、次のSQLを貼り付けて実行します。

   ```sql
   CREATE TABLE IF NOT EXISTS memories (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     memo TEXT NOT NULL DEFAULT '',
     owners_json TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   ```

   このSQLは `migrations/0001_memories.sql` にもあります。

## 2. WorkerにJavaScriptを追加する

1. Cloudflareで **Workers & Pages → `trpg-character-app-api` → Edit code** を開きます。
2. このリポジトリの [`worker-memory-routes.js`](worker-memory-routes.js) を開き、**先頭コメントからファイル末尾まで全部コピー**します。
3. Workerのコードに戻り、次の行を探します。この行はファイル末尾ではなく、`setupPage` と既存の補助関数の後にあります。

   ```js
   export default {
     async fetch(request, env) {
   ```

   コピーしたコードは、`export default {` の**直前**に貼り付けます。つまり、コピーした2つの関数は `export default` の外側に置きます。`fetch` の中には貼り付けません。
4. Worker内で次の行を探します。

   ```js
   "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
   ```

   これを次の行に置き換えます。

   ```js
   "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
   ```

5. `async fetch(request, env) {` の中でOPTIONS処理を探します。その `if (request.method === "OPTIONS") { ... }` ブロックが終わった直後に、次の2行を追加します。

   ```js
   const memoryResponse = await handleMemoryRequest(request, env, url);
   if (memoryResponse) return memoryResponse;
   ```

6. **Save and deploy** を押します。

貼り付けるJavaScriptは、Workerにもともとある `json`、`hashPassword`、`fromBase64`、`equalSecret` 関数を使います。これらの関数は削除・変更しないでください。

## 保存時の認証

思い出の品の一覧表示にはパスワードは不要です。新規作成・編集・削除では、対象の思い出の品の取得者のうち1人のキャラクターパスワードを入力します。編集時に取得者を変更する場合も、変更前の取得者のパスワードで認証します。
