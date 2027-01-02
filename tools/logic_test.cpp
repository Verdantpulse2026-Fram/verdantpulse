// ทดสอบตรรกะเฟิร์มแวร์บนคอมพิวเตอร์ (ต้องมีโฟลเดอร์ src ของ ArduinoJson 7)
//   g++ -std=c++17 -I ArduinoJson/src tools/logic_test.cpp -o logic_test && ./logic_test
#include <cstdio>
#include <cstring>
#include "../firmware/VerdantPulse/vp_setup.h"
static int bad = 0, all = 0;
#define CHECK(x) do { all++; if (!(x)) { bad++; printf("FAIL line %d: %s\n", __LINE__, #x); } } while (0)
static bool is(const char* a, const char* b) { return a && b ? !strcmp(a, b) : a == b; }
static const char* load(const char* json, Setup& s) { JsonDocument d; if (deserializeJson(d, json)) return "bad json"; return parseSetup(d.as<JsonObjectConst>(), s); }
#define ERR(json, e) do { Setup q; CHECK(is(load(json, q), e)); } while (0)

int main() {
  Setup s;
  CHECK(!load(R"({"in":{"i0":{"type":"soil","pin":34,"a":3000,"b":1300},"i1":{"type":"dht22","pin":4},"i2":{"type":"float","pin":33,"low":true},"i3":{"type":"pir","pin":35,"low":false}},
    "out":{"o0":{"type":"pump","pin":26,"low":true},"o1":{"type":"fan","pin":27,"low":false},"o2":{"type":"light","pin":25,"low":true}},
    "rules":{"r0":{"on":true,"out":"o0","sec":9999,"gap":60,"c0":{"in":"i0","op":"lt","v":35},"end":60},
             "r1":{"on":true,"out":"o1","hold":true,"c0":{"in":"i1","op":"gt","v":32},"end":30},
             "r2":{"on":true,"out":"o2","t":390,"days":2,"sec":36000},
             "r3":{"on":true,"out":"o0","t":390,"days":127,"sec":30,"c0":{"in":"i0","op":"lt","v":50}},
             "r4":{"on":true,"out":"o2","hold":true,"c0":{"in":"i3","op":"is","v":1},"c1":{"in":"i1h","op":"gt","v":40}}}})", s));
  const Rule &water = s.rules[0], &fan = s.rules[1], &lamp = s.rules[2], &morning = s.rules[3], &motion = s.rules[4];
  CHECK(water.sec == 300); CHECK(lamp.sec == 36000); CHECK(!water.hold); CHECK(fan.hold && fan.hasEnd); CHECK(lamp.timed && morning.timed && !water.timed);
  CHECK(motion.c[1].ch == 3); CHECK(!s.rules[5].used); CHECK(s.in[1].low);

  Values x; Clock k; k.ready = true; k.wday = 1; k.minute = 390; k.stamp = 1000;
  x.v[4] = 1; x.v[6] = 0;
  CHECK(!ruleShouldStart(water, x, 99999, false, k, 0));            // เซนเซอร์อ่านไม่ได้
  x.v[0] = 20; x.v[2] = 28; x.v[3] = 60;
  CHECK(ruleShouldStart(water, x, 3600, false, k, 0)); CHECK(!ruleShouldStart(water, x, 3599, false, k, 0));   // พักครบ / ไม่ครบ
  x.v[0] = 35; CHECK(!ruleShouldStart(water, x, 99999, false, k, 0));
  CHECK(!ruleShouldStart(fan, x, 0, false, k, 0)); x.v[2] = 33; CHECK(ruleShouldStart(fan, x, 0, false, k, 0)); CHECK(!ruleShouldStart(fan, x, 0, true, k, 0));
  CHECK(ruleShouldStart(lamp, x, 0, false, k, 0)); CHECK(!ruleShouldStart(lamp, x, 0, false, k, 1000));        // ยิงไปแล้วในนาทีนี้
  k.wday = 2; CHECK(!ruleShouldStart(lamp, x, 0, false, k, 0)); CHECK(ruleShouldStart(morning, x, 0, false, k, 0));
  x.v[0] = 55; CHECK(!ruleShouldStart(morning, x, 0, false, k, 0));                                            // ตามเวลา แต่ดินยังชื้น
  k.minute = 391; x.v[0] = 20; CHECK(!ruleShouldStart(morning, x, 0, false, k, 0));
  k.minute = 390; k.ready = false; CHECK(!ruleShouldStart(morning, x, 0, false, k, 0));
  CHECK(!ruleShouldStart(motion, x, 0, false, k, 0)); x.v[6] = 1; CHECK(ruleShouldStart(motion, x, 0, false, k, 0));
  x.v[3] = 30; CHECK(!ruleShouldStart(motion, x, 0, false, k, 0));

  x.v[0] = 40;
  CHECK(!stopReason(OUT_PUMP, MODE_AUTO, SRC_RULE, &water, x, true, 1000, 20000));
  CHECK(is(stopReason(OUT_PUMP, MODE_AUTO, SRC_RULE, &water, x, true, 20000, 20000), "done"));
  CHECK(is(stopReason(OUT_PUMP, MODE_AUTO, SRC_RULE, &water, x, false, 1000, 20000), "tank"));
  x.v[0] = 60; CHECK(is(stopReason(OUT_PUMP, MODE_AUTO, SRC_RULE, &water, x, true, 1000, 20000), "end"));
  x.v[0] = NAN; CHECK(is(stopReason(OUT_PUMP, MODE_AUTO, SRC_RULE, &water, x, true, 1000, 20000), "sensor"));
  CHECK(!stopReason(OUT_PUMP, MODE_MANUAL, SRC_MANUAL, nullptr, x, true, 1000, 20000));
  CHECK(is(stopReason(OUT_PUMP, MODE_MANUAL, SRC_MANUAL, nullptr, x, true, 300000, 0), "done"));               // เพดาน 300 วินาที
  CHECK(is(stopReason(OUT_VALVE, MODE_MANUAL, SRC_MANUAL, nullptr, x, true, 300000, 999999), "done"));
  CHECK(!stopReason(OUT_VALVE, MODE_MANUAL, SRC_MANUAL, nullptr, x, false, 1000, 20000));                      // วาล์วไม่เกี่ยวกับถัง
  CHECK(!stopReason(OUT_LIGHT, MODE_MANUAL, SRC_MANUAL, nullptr, x, true, 999999999, 0));                      // เปิดค้างได้
  CHECK(is(stopReason(OUT_LIGHT, MODE_OFF, SRC_MANUAL, nullptr, x, true, 1, 0), "mode"));
  CHECK(is(stopReason(OUT_LIGHT, MODE_MANUAL, SRC_TIME, &lamp, x, true, 1, 0), "mode"));
  x.v[2] = 31; CHECK(!stopReason(OUT_FAN, MODE_AUTO, SRC_RULE, &fan, x, true, 1, 0));                          // ยังไม่ถึงจุดหยุด
  x.v[2] = 30; CHECK(is(stopReason(OUT_FAN, MODE_AUTO, SRC_RULE, &fan, x, true, 1, 0), "end"));
  x.v[2] = NAN; CHECK(is(stopReason(OUT_FAN, MODE_AUTO, SRC_RULE, &fan, x, true, 1, 0), "sensor"));
  x.v[3] = 60; CHECK(!stopReason(OUT_LIGHT, MODE_AUTO, SRC_RULE, &motion, x, true, 1, 0)); x.v[6] = 0; CHECK(is(stopReason(OUT_LIGHT, MODE_AUTO, SRC_RULE, &motion, x, true, 1, 0), "end"));
  Rule off = fan; off.on = false; x.v[2] = 35; CHECK(is(stopReason(OUT_FAN, MODE_AUTO, SRC_RULE, &off, x, true, 1, 0), "mode"));

  CHECK(tankOk(s, x)); x.v[4] = 0; CHECK(!tankOk(s, x)); x.v[4] = NAN; CHECK(!tankOk(s, x)); CHECK(tankOk(Setup(), x));   // ไม่มีลูกลอย = ไม่ล็อก
  CHECK(analogPercent(IN_SOIL, 3000, 3000, 1300) == 0); CHECK(analogPercent(IN_SOIL, 1300, 3000, 1300) == 100);
  CHECK(isnan(analogPercent(IN_SOIL, 0, 3000, 1300))); CHECK(isnan(analogPercent(IN_SOIL, 4095, 3000, 1300))); CHECK(analogPercent(IN_ANALOG, 0, 0, 4095) == 0);
  // เซนเซอร์ดินแบบแท่งเหล็ก
  CHECK(analogPercent(IN_SOIL, 4095, 3500, 1300, true) == 0); CHECK(isnan(analogPercent(IN_SOIL, 0, 3500, 1300, true))); CHECK(analogPercent(IN_SOIL, 400, 3500, 1300, true) == 100); CHECK(isnan(analogPercent(IN_SOIL, 400, 3500, 1300)));
  {
    Setup d; CHECK(!load(R"({"in":{"i0":{"type":"soil","pin":32,"a":3500,"b":1300,"rod":true},"i1":{"type":"soil","pin":35,"a":3500,"b":1300},"i2":{"type":"ldr","pin":33,"a":4000,"b":200,"rod":true}},
      "out":{"o0":{"type":"pump","pin":26},"o1":{"type":"valve","pin":27},"o2":{"type":"fan","pin":25}},
      "rules":{"r0":{"on":true,"out":"o0","sec":20,"gap":1,"c0":{"in":"i0","op":"lt","v":35}},"r1":{"on":true,"out":"o1","sec":20,"gap":1,"c0":{"in":"i1","op":"lt","v":35}},
        "r2":{"on":true,"out":"o2","sec":20,"gap":1,"c0":{"in":"i0","op":"lt","v":35}},"r3":{"on":true,"out":"o1","sec":20,"gap":1,"c0":{"in":"i0","op":"lt","v":35},"c1":{"in":"i1","op":"lt","v":50}}}})", d));
    CHECK(d.in[0].rod); CHECK(!d.in[1].rod); CHECK(!d.in[2].rod);
    Values y; y.v[0] = 0; y.v[2] = 0; DryGuard g;
    CHECK(!g.starting(1, d, y)); CHECK(!g.starting(2, d, y));                                                          // เซนเซอร์ธรรมดาและพัดลมไม่นับ
    for (int n = 0; n < 3; n++) { CHECK(!g.locked(0)); CHECK(g.starting(0, d, y)); } CHECK(g.locked(0)); CHECK(!g.starting(0, d, y)); CHECK(!g.locked(3));   // ครบ 3 รอบแล้วล็อกเฉพาะเงื่อนไขนั้น
    g.hide(d, y, 1); CHECK(y.v[0] == 0); g.hide(d, y, 1 << 3); CHECK(y.v[0] == 0); g.hide(d, y, 0); CHECK(isnan(y.v[0])); CHECK(y.v[2] == 0);   // รอให้รอบที่ทำอยู่จบก่อน
    CHECK(!g.recover(d, y)); y.v[0] = 1; CHECK(!g.recover(d, y)); CHECK(g.locked(0)); y.v[0] = 5; CHECK(g.recover(d, y)); CHECK(!g.locked(0)); CHECK(!g.recover(d, y)); g.hide(d, y, 0); CHECK(y.v[0] == 5);
    y.v[0] = 20; CHECK(!g.starting(0, d, y));                                                                          // แห้งแต่ยังอ่านค่าได้ รดต่อได้ไม่จำกัดรอบ
    d.in[1].rod = true; y.v[0] = 0; y.v[2] = 30; CHECK(g.starting(3, d, y)); CHECK(!g.recover(d, y)); CHECK(g.n[3] == 1);   // ตัวที่สองเปียก ไม่ล้างตัวนับของตัวที่หลุด
  }
  CHECK(commandFresh(1000000, 995000)); CHECK(!commandFresh(1000000, 960000)); CHECK(clampSec(OUT_PUMP, 0) == 1); CHECK(clampSec(OUT_FAN, 999999) == 43200);

  // ปุ่มหน้าตู้
  In btn; btn.type = IN_BUTTON; btn.out = 0;
  CHECK(panelAction(btn, MODE_PANEL, true, false) == 1); CHECK(panelAction(btn, MODE_PANEL, false, true) == 0); CHECK(panelAction(btn, MODE_PANEL, true, true) == -1);   // กดเปิด ปล่อยไม่มีผล กดอีกครั้งปิด
  for (Mode m : {MODE_MANUAL, MODE_AUTO, MODE_OFF}) CHECK(panelAction(btn, m, true, false) == 0);
  btn.latch = true; CHECK(panelAction(btn, MODE_PANEL, true, false) == 1); CHECK(panelAction(btn, MODE_PANEL, false, true) == -1); CHECK(panelAction(btn, MODE_PANEL, true, true) == 0); CHECK(panelAction(btn, MODE_PANEL, false, false) == 0);
  btn.out = -1; CHECK(panelAction(btn, MODE_PANEL, true, false) == 0);
  Debounce db; int hits = 0; for (int c : "1011010111111111") if (c && db.feed(c == '1')) hits++; CHECK(hits == 1 && db.state); for (int i = 0; i < 3; i++) hits += db.feed(false); CHECK(hits == 1); CHECK(!db.feed(true) && db.state);
  CHECK(!stopReason(OUT_PUMP, MODE_PANEL, SRC_PANEL, nullptr, x, true, 1000, 20000)); CHECK(is(stopReason(OUT_PUMP, MODE_PANEL, SRC_PANEL, nullptr, x, true, 300000, 0), "done")); CHECK(is(stopReason(OUT_PUMP, MODE_PANEL, SRC_PANEL, nullptr, x, false, 1, 0), "tank"));
  CHECK(is(stopReason(OUT_FAN, MODE_PANEL, SRC_RULE, &fan, x, true, 1, 0), "mode")); CHECK(is(stopReason(OUT_FAN, MODE_OFF, SRC_PANEL, nullptr, x, true, 1, 0), "mode")); CHECK(!stopReason(OUT_LIGHT, MODE_MANUAL, SRC_PANEL, nullptr, x, true, 999999999, 0));
  CHECK(modeOf("panel") == MODE_PANEL && is(modeName(MODE_PANEL), "panel") && MODE_OFF == 2 && MODE_PANEL == 3);

  // ค่าที่ต้องปฏิเสธก่อนบันทึก
  ERR(R"({"in":{"i0":{"type":"soil","pin":6}}})", "in_pin"); ERR(R"({"in":{"i0":{"type":"soil","pin":26}}})", "in_pin"); ERR(R"({"in":{"i0":{"type":"dht22","pin":34}}})", "in_pin");
  ERR(R"({"in":{"i0":{"type":"laser","pin":4}}})", "in_type"); ERR(R"({"in":{"i0":{"type":"soil","pin":34,"a":5,"b":5}}})", "in_cal");
  for (int p : {-1, 0, 1, 2, 3, 5, 6, 11, 12, 14, 15, 20, 24, 34, 39, 40, 99}) CHECK(!pinOkOut(p));
  ERR(R"({"out":{"o0":{"type":"pump","pin":12}}})", "out_pin"); ERR(R"({"in":{"i0":{"type":"dht22","pin":26}},"out":{"o0":{"type":"pump","pin":26}}})", "pin_twice");
  ERR(R"({"out":{"o0":{"type":"pump","pin":26}},"rules":{"r0":{"on":true,"out":"o1","t":1,"days":1}}})", "rule_out");
  ERR(R"({"out":{"o0":{"type":"pump","pin":26}},"rules":{"r0":{"on":true,"out":"o0"}}})", "rule_cond");
  ERR(R"({"in":{"i0":{"type":"soil","pin":34}},"out":{"o0":{"type":"pump","pin":26}},"rules":{"r0":{"on":true,"out":"o0","c0":{"in":"i0h","op":"lt","v":3}}}})", "rule_cond");
  ERR(R"({"in":{"i0":{"type":"soil","pin":34}},"out":{"o0":{"type":"pump","pin":26}},"rules":{"r0":{"on":true,"out":"o0","c0":{"in":"i0","op":"lt","v":30},"end":30}}})", "rule_end");
  ERR(R"({"in":{"i0":{"type":"soil","pin":34}},"out":{"o0":{"type":"fan","pin":26}},"rules":{"r0":{"on":true,"out":"o0","hold":true,"c0":{"in":"i0","op":"lt","v":30}}}})", "rule_end");
  ERR(R"({"out":{"o0":{"type":"pump","pin":26}},"rules":{"r0":{"on":true,"out":"o0","t":1440,"days":1}}})", "rule_time");
  ERR(R"({"in":{"i0":{"type":"button","pin":33,"out":"o1"}},"out":{"o0":{"type":"pump","pin":26}}})", "in_out");
  ERR(R"({"in":{"i0":{"type":"button","pin":33,"out":"o0","sec":60,"latch":true}},"out":{"o0":{"type":"pump","pin":26}}})", nullptr);
  ERR("{}", nullptr);
  printf("%d checks, %d failed\n", all, bad);
  return bad != 0;
}
