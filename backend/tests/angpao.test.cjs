const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadModule(relativePath, dependencies = {}) {
  const filename = path.resolve(__dirname, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const context = vm.createContext({
    exports: {},
    console,
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith("node:")) return require(name);
      if (name === "./guestValidation" || name === "../guestValidation") {
        return loadModule("../src/guestValidation.ts").exports;
      }
      if (name === "../angpaoValidation") {
        return loadModule("../src/angpaoValidation.ts").exports;
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });
  vm.runInContext(source, context, { filename });
  return context;
}

function routeHarness({ postgres, sqlite = {}, supabase } = {}) {
  const handlers = {};
  const router = Object.fromEntries(
    ["get", "post", "patch", "delete"].map((method) => [
      method,
      (route, handler) => {
        handlers[`${method} ${route}`] = handler;
      },
    ])
  );
  loadModule("../src/routes/angpao.ts", {
    express: { Router: () => router },
    "../postgres": { postgresService: postgres || {}, isPostgresConnected: () => Boolean(postgres) },
    "../sqlite": { sqliteService: sqlite },
    "../supabase": { getSupabaseClient: () => supabase, isSupabaseConfigured: () => Boolean(supabase) },
    "../auth": { verifyToken: () => ({ id: "usr_1", role: "admin" }) },
  });
  return async (method, route, body, id = "ang_1", headers = {}) => {
    const response = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };
    await handlers[`${method} ${route}`]({ body, params: { id }, headers }, response);
    return response;
  };
}

test("POST /api/angpao validates donorName, method, and amount rules", async () => {
  const invoke = routeHarness({
    sqlite: {
      createAngpaoRecord() {
        assert.fail("Invalid angpao reached persistence");
      },
    },
  });

  const missingName = await invoke("post", "/", { donorName: "   ", method: "cash", amount: 100000 });
  assert.equal(missingName.statusCode, 400);

  const zeroCash = await invoke("post", "/", { donorName: "Budi", method: "cash", amount: 0 });
  assert.equal(zeroCash.statusCode, 400);

  const zeroGiftNoDesc = await invoke("post", "/", { donorName: "Budi", method: "gift", amount: 0 });
  assert.equal(zeroGiftNoDesc.statusCode, 400);

  const invalidMethod = await invoke("post", "/", { donorName: "Budi", method: "crypto", amount: 50000 });
  assert.equal(invalidMethod.statusCode, 400);
});

test("POST /api/angpao creates cash and gift records and normalizes phone numbers", async () => {
  const created = [];
  const invoke = routeHarness({
    sqlite: {
      createAngpaoRecord(input) {
        created.push(input);
        return { ...input, thankedAt: input.isThanked ? input.createdAt : null, updatedAt: input.createdAt };
      },
    },
  });

  const cashRes = await invoke("post", "/", {
    donorName: "  Bpk. Ahmad  ",
    donorPhone: "0812-3456-7890",
    side: "pria",
    method: "cash",
    amount: 200000,
    envelopeCode: "Amplop #12",
    notes: "Meja penerima tamu depan",
  });
  assert.equal(cashRes.statusCode, 201);
  assert.equal(cashRes.body.record.donorName, "Bpk. Ahmad");
  assert.equal(cashRes.body.record.donorPhone, "6281234567890");
  assert.equal(cashRes.body.record.amount, 200000);
  assert.match(cashRes.body.record.id, /^ang_[0-9a-f-]{36}$/);

  const giftRes = await invoke("post", "/", {
    donorName: "Siti Rahma",
    method: "gift",
    amount: 0,
    giftDescription: "Set peralatan makan keramik",
  });
  assert.equal(giftRes.statusCode, 201);
  assert.equal(giftRes.body.record.method, "gift");
  assert.equal(giftRes.body.record.giftDescription, "Set peralatan makan keramik");
});

test("PATCH /api/angpao/:id validates merged method/amount state and updates thanked status", async () => {
  const existing = {
    id: "ang_1",
    guestId: null,
    donorName: "Dewi",
    donorPhone: "6281234567890",
    side: "wanita",
    method: "gift",
    amount: 0,
    envelopeCode: "",
    giftDescription: "Blender",
    isThanked: false,
    thankedAt: null,
    receivedAt: "2026-11-28T10:00:00.000Z",
    notes: "",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
  };

  const invoke = routeHarness({
    sqlite: {
      getAngpaoRecordById(id) {
        return id === "ang_1" ? existing : null;
      },
      updateAngpaoRecord(id, updates) {
        assert.equal(id, "ang_1");
        return { ...existing, ...updates, thankedAt: updates.isThanked ? "2026-11-29T00:00:00.000Z" : null };
      },
    },
  });

  // Switching gift (amount=0) to cash without providing amount > 0 must fail
  const invalidSwitch = await invoke("patch", "/:id", { method: "cash" }, "ang_1");
  assert.equal(invalidSwitch.statusCode, 400);

  const missingRes = await invoke("patch", "/:id", { isThanked: true }, "ang_missing");
  assert.equal(missingRes.statusCode, 404);

  const thankRes = await invoke("patch", "/:id", { isThanked: true }, "ang_1");
  assert.equal(thankRes.statusCode, 200);
  assert.equal(thankRes.body.record.isThanked, true);
  assert.ok(thankRes.body.record.thankedAt);
});

test("GET /api/angpao returns records and accurate computed summary", async () => {
  const sampleRecords = [
    {
      id: "ang_1",
      guestId: "g_1",
      donorName: "Budi",
      donorPhone: "6281234567890",
      side: "pria",
      method: "cash",
      amount: 500000,
      envelopeCode: "#01",
      giftDescription: "",
      isThanked: true,
      thankedAt: "2026-11-28T12:00:00.000Z",
      receivedAt: "2026-11-28T10:00:00.000Z",
      notes: "",
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
    {
      id: "ang_2",
      guestId: null,
      donorName: "Rina",
      donorPhone: "",
      side: "wanita",
      method: "transfer",
      amount: 300000,
      envelopeCode: "BCA",
      giftDescription: "",
      isThanked: false,
      thankedAt: null,
      receivedAt: "2026-11-28T11:00:00.000Z",
      notes: "",
      createdAt: "2026-11-28T11:00:00.000Z",
      updatedAt: "2026-11-28T11:00:00.000Z",
    },
    {
      id: "ang_3",
      guestId: null,
      donorName: "Andi",
      donorPhone: "",
      side: "bersama",
      method: "ewallet",
      amount: 150000,
      envelopeCode: "QRIS",
      giftDescription: "",
      isThanked: false,
      thankedAt: null,
      receivedAt: "2026-11-28T11:30:00.000Z",
      notes: "",
      createdAt: "2026-11-28T11:30:00.000Z",
      updatedAt: "2026-11-28T11:30:00.000Z",
    },
    {
      id: "ang_4",
      guestId: null,
      donorName: "Sari",
      donorPhone: "",
      side: "wanita",
      method: "gift",
      amount: 0,
      envelopeCode: "",
      giftDescription: "Sprei King Koil",
      isThanked: false,
      thankedAt: null,
      receivedAt: "2026-11-28T11:45:00.000Z",
      notes: "",
      createdAt: "2026-11-28T11:45:00.000Z",
      updatedAt: "2026-11-28T11:45:00.000Z",
    },
  ];

  const invoke = routeHarness({
    sqlite: {
      getAngpaoRecords: () => sampleRecords,
    },
  });

  const res = await invoke("get", "/");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.records.length, 4);
  assert.equal(res.body.summary.totalAmount, 950000);
  assert.equal(res.body.summary.totalCount, 4);
  assert.equal(res.body.summary.thankedCount, 1);
  assert.equal(res.body.summary.unthankedCount, 3);
  assert.equal(res.body.summary.cashAmount, 500000);
  assert.equal(res.body.summary.transferAmount, 300000);
  assert.equal(res.body.summary.ewalletAmount, 150000);
  assert.equal(res.body.summary.giftCount, 1);
  assert.equal(res.body.summary.priaAmount, 500000);
  assert.equal(res.body.summary.wanitaAmount, 300000);
  assert.equal(res.body.summary.bersamaAmount, 150000);
});

test("DELETE /api/angpao/:id soft deletes existing record and returns 404 when missing", async () => {
  const invoke = routeHarness({
    sqlite: {
      deleteAngpaoRecord: (id) => id === "ang_1",
    },
  });

  const okRes = await invoke("delete", "/:id", undefined, "ang_1");
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.success, true);

  const missingRes = await invoke("delete", "/:id", undefined, "ang_missing");
  assert.equal(missingRes.statusCode, 404);
});
