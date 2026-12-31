<script setup lang="ts">
import { computed, h, onUnmounted, reactive, ref, shallowRef, watchEffect } from "vue";
import { withBase } from "vitepress";
import {
  PrinterConnection,
  transportsSupported,
  type LabelPrinter,
  type Transport,
} from "../../packages/core/src/printer";
import { PhomemoPrinter, phomemoProfiles } from "../../packages/core/src/phomemo";
import { stockFor } from "./stock";
import { BrotherPtPrinter } from "../../packages/core/src/brother";
import {
  PRINTERS,
  feedOf,
  labelPixels,
  matchRoll,
  mediaKindById,
  resolveMediaKind,
} from "../../packages/core/src/media";
import { canvasBitmap, encodePng1, toBase64 } from "../../packages/core/src/png";
import { paths, artwork } from "./symbols";
import { draw, type Design } from "./label";
import "./maker.css";

const Icon = ({ name }: { name: keyof typeof paths }) =>
  h("svg", { viewBox: "0 0 24 24", "aria-hidden": true }, [h("path", { d: paths[name] })]);
const modes = ["Text", "QR code", "Barcode"] as const;
const values = reactive({ Text: "Coffee beans", "QR code": "", Barcode: "" });
const mode = ref<Design["mode"]>("Text");
const style = reactive<Omit<Design, "mode" | "value">>({
  font: "sans-serif",
  align: "center",
  bold: true,
  invert: false,
  icon: "coffee",
});
const alignments = ["left", "center", "right"] as const;
const icons = ["none", ...Object.keys(artwork)] as Design["icon"][];
const supported = transportsSupported();
const dialog = ref<HTMLDialogElement>();
const printer = shallowRef<LabelPrinter>();
const snapshot = shallowRef<ReturnType<LabelPrinter["getSnapshot"]>>();
const profile = computed(() =>
  (printer.value?.family === "phomemo" ? phomemoProfiles : PRINTERS).find(
    (p) => p.model === snapshot.value?.model,
  ),
);
const direct = computed(() => (snapshot.value?.connected ? profile.value : undefined));
const busy = ref(false);
const notice = ref("");
const copies = ref(1);
const selected = ref("40x14");
const width = ref(40),
  height = ref(14);
const sizes = computed(() => stockFor(direct.value));
const size = computed(
  () =>
    sizes.value.find((s) => s.id === selected.value) ??
    (!direct.value && selected.value === "custom"
      ? { ...sizes.value[0], widthMm: width.value, heightMm: height.value }
      : sizes.value[0]),
);
const pixels = computed(() =>
  direct.value
    ? labelPixels(size.value, direct.value)
    : { w: Math.round(size.value.widthMm * 8), h: Math.round(size.value.heightMm * 8), dpmm: 8 },
);
const canvas = shallowRef<HTMLCanvasElement>();
const image = ref("");
const problem = ref("");
const page = document.createElement("style");
document.head.append(page);
watchEffect(async (cleanup) => {
  const d = { ...style, mode: mode.value, value: values[mode.value] };
  const { widthMm: w, heightMm: h } = size.value;
  canvas.value = undefined;
  image.value = problem.value = notice.value = "";
  if (![w, h].every((n) => Number.isFinite(n) && n >= 5 && n <= 200)) {
    problem.value = "Choose dimensions between 5 and 200 mm.";
    return;
  }
  if (!d.value.trim()) return;
  page.textContent = `@media print { @page {size:${w}mm ${h}mm; margin:0} }`;
  let stale = false;
  cleanup(() => {
    stale = true;
  });
  try {
    const result = await draw(d, pixels.value);
    const png =
      typeof CompressionStream === "undefined"
        ? result.toDataURL()
        : "data:image/png;base64," + toBase64(await encodePng1(canvasBitmap(result), pixels.value.dpmm));
    if (stale) return;
    canvas.value = result;
    image.value = png;
  } catch (e) {
    if (!stale) problem.value = e instanceof Error ? e.message : "Unable to render this label.";
  }
});

function systemSize() {
  const { widthMm, heightMm } = size.value;
  return stockFor().find((s) => s.widthMm === widthMm && s.heightMm === heightMm)?.id ?? "40x14";
}

let unsubscribe: (() => void) | undefined;
async function disconnect() {
  unsubscribe?.();
  if (direct.value) selected.value = systemSize();
  snapshot.value = undefined;
  await printer.value?.disconnect();
  printer.value = undefined;
}
onUnmounted(() => {
  page.remove();
  void disconnect();
});

async function connect(link: Transport, family: LabelPrinter["family"] = "niimbot") {
  busy.value = true;
  try {
    notice.value = "";
    const previous = size.value;
    if (printer.value) await disconnect();
    const device =
      family === "phomemo"
        ? new PhomemoPrinter()
        : family === "brother-pt"
          ? new BrotherPtPrinter("pt")
          : new PrinterConnection();
    printer.value = device;
    const update = () => {
      const next = device.getSnapshot();
      if (snapshot.value?.connected && !next.connected) selected.value = systemSize();
      snapshot.value = next;
    };
    unsubscribe = device.subscribe(update);
    await device.connect(link);
    update();
    if (direct.value) {
      const roll = snapshot.value?.roll;
      const match = roll && matchRoll(roll, direct.value);
      const preferred =
        sizes.value.find((s) => s.id === match?.sizeId) ??
        sizes.value.find((s) => s.widthMm === previous.widthMm && s.heightMm === previous.heightMm) ??
        sizes.value.find((s) => s.widthMm === 40 && s.heightMm === 12);
      selected.value = (preferred ?? sizes.value[0]).id;
      dialog.value?.close();
    }
  } catch (e) {
    notice.value = String(e);
  } finally {
    busy.value = false;
  }
}

async function printLabel() {
  if (!canvas.value || busy.value) return;
  if (!direct.value) return window.print();
  const stock = size.value;
  const mediaKind = resolveMediaKind({ sizeId: stock.id, rollType: snapshot.value?.roll?.type });
  busy.value = true;
  try {
    const transferOnly = direct.value.family === "phomemo";
    const result = await printer.value!.print([{ canvas: canvas.value, name: "Label", qty: copies.value }], {
      density: direct.value.densityDefault,
      direction: feedOf(stock),
      label: stock,
      mediaKind,
      labelType: mediaKindById(mediaKind).labelType,
    });
    notice.value =
      `${result.printed} of ${result.total} ${transferOnly ? "sent" : "printed"}. ${result.error ?? ""}` +
      (result.uncertain ? " Check the printer before retrying." : "");
  } catch (e) {
    notice.value = String(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="maker">
    <header>
      <div>
        <strong><img :src="withBase('/icon.svg')" alt="" />labebal</strong>
        <a :href="withBase('/overview')"><Icon name="book" /> Docs</a>
        <a href="https://github.com/formless63/labebal">GitHub ↗︎</a>
      </div>
    </header>
    <div class="workspace">
      <div class="heading">
        <h1>Label maker</h1>
        <button :disabled="busy" @click="dialog?.showModal()">
          <Icon name="printer" />{{ direct?.name || "Connect printer" }}
        </button>
      </div>
      <div class="panels">
        <fieldset :disabled="busy" class="editor">
          <div class="tabs">
            <button v-for="m in modes" :key="m" :aria-pressed="mode === m" @click="mode = m">
              <Icon :name="m" />{{ m }}
            </button>
          </div>
          <label
            >{{ mode === "Text" ? "Label text" : mode === "Barcode" ? "Barcode value (Code 128)" : "Text or URL" }}
            <textarea
              v-model="values[mode]"
              maxlength="500"
              :placeholder="mode === 'QR code' ? 'https://example.com' : 'Enter text'"
            />
          </label>
          <template v-if="mode === 'Text'">
            <div class="format">
              <select v-model="style.font" aria-label="Font">
                <option value="sans-serif">Sans serif</option>
                <option value="serif">Serif</option>
                <option value="monospace">Monospace</option>
              </select>
              <button aria-label="Bold" :aria-pressed="style.bold" @click="style.bold = !style.bold">
                <b>B</b>
              </button>
              <div class="group">
                <button
                  v-for="a in alignments"
                  :key="a"
                  :aria-label="'Align ' + a"
                  :aria-pressed="style.align === a"
                  @click="style.align = a"
                >
                  <Icon :name="a" />
                </button>
              </div>
            </div>
            <div>
              Icon
              <div class="icons">
                <button
                  v-for="i in icons"
                  :key="i"
                  :aria-label="i"
                  :title="i"
                  :aria-pressed="style.icon === i"
                  @click="style.icon = i"
                >
                  <Icon :name="i" />
                </button>
              </div>
            </div>
          </template>
          <label class="toggle">Invert colors<input type="checkbox" v-model="style.invert" /></label>
        </fieldset>
        <section>
          <div class="preview">
            <div>
              <Icon name="eye" /> Preview <span>{{ pixels.w || 0 }} × {{ pixels.h || 0 }} dots</span>
            </div>
            <img
              v-if="image"
              :src="image"
              alt="Label preview"
              :style="{ maxWidth: (205 * pixels.w) / pixels.h + 'px' }"
            />
            <p v-else role="status">
              {{ problem || (values[mode].trim() ? "Rendering…" : "Enter text to preview") }}
            </p>
          </div>
          <fieldset :disabled="busy">
            <div class="options">
              <label
                >Label size<select v-model="selected">
                  <option v-for="s in sizes" :key="s.id" :value="s.id">
                    {{ s.widthMm }} × {{ s.heightMm }} mm
                  </option>
                  <option v-if="!direct" value="custom">Custom size</option>
                </select></label
              >
              <div>
                Copies
                <div class="group">
                  <button aria-label="Fewer copies" :disabled="copies <= 1" @click="copies--">
                    <Icon name="minus" /></button
                  >{{ copies
                  }}<button aria-label="More copies" :disabled="copies >= 50" @click="copies++">
                    <Icon name="plus" />
                  </button>
                </div>
              </div>
            </div>
            <div class="options" v-if="selected === 'custom' && !direct">
              <label>Width (mm)<input type="number" min="5" max="200" v-model.number="width" /></label>
              <label>Height (mm)<input type="number" min="5" max="200" v-model.number="height" /></label>
            </div>
            <p v-if="direct">
              Check that the label size matches your roll.
              <span v-if="direct.family === 'phomemo'">The printable band is 12 mm wide.</span>
              {{ direct.unverified ? "Experimental model. Try one copy first." : "" }}
            </p>
            <div class="actions">
              <a :href="image || undefined" :aria-disabled="!image" download="label.png"
                ><Icon name="download" /> Save PNG</a
              >
              <button class="primary" :disabled="!canvas" @click="printLabel">
                <Icon name="printer" />{{
                  busy ? "Working…" : copies === 1 ? "Print label" : "Print " + copies + " labels"
                }}
              </button>
            </div>
          </fieldset>
          <p role="status" v-if="notice || snapshot?.error || snapshot?.progress">
            {{ notice || snapshot?.error || snapshot?.status }}
          </p>
        </section>
      </div>
      <footer><Icon name="lock" /> Your label stays on this device.</footer>
    </div>
    <dialog ref="dialog" aria-label="Printer setup">
      <div class="heading">
        <h2>Printer setup</h2>
        <button aria-label="Close" @click="dialog?.close()"><Icon name="close" /></button>
      </div>
      <p role="status">{{ notice || snapshot?.error || snapshot?.status }}</p>
      <template v-if="snapshot?.connected">
        <p v-if="!direct">This model isn’t supported for direct printing.</p>
        <button :disabled="busy" @click="disconnect">Disconnect</button>
      </template>
      <fieldset v-else :disabled="busy">
        <b>Phomemo D30 / Q30</b>
        <button v-if="supported.bluetooth" @click="connect('bluetooth', 'phomemo')">
          Pair Phomemo via Bluetooth
        </button>
        <a :href="withBase('/printers/PHOMEMO')" target="_blank" rel="noopener">Phomemo setup guide ↗︎</a>
        <p v-if="!supported.bluetooth">Web Bluetooth is unavailable here. Use Save PNG with your printer app.</p>
        <b>Niimbot N1 / B18, M2, B1 or D110</b>
        <button v-if="supported.bluetooth" @click="connect('bluetooth')">Connect via Bluetooth</button>
        <button v-if="supported.serial" @click="connect('serial')">Connect via USB serial</button>
        <template v-if="supported.serial"
          ><b>Brother PT-D610BT</b
          ><button @click="connect('serial', 'brother-pt')">Connect via serial</button></template
        >
        <p>For direct pairing, try Chrome on Android for Bluetooth or Chrome or Edge on a computer for serial.</p>
      </fieldset>
      <b>System printer or printer app</b>
      <p>
        With no printer connected, Print label opens your system print dialog. Match the paper size and use 100%
        scale with no margins. On iPhone or for app-only printers, save the PNG and import it into the printer’s
        app.
      </p>
    </dialog>
  </main>
  <Teleport to="body"
    ><div v-if="image" class="paper">
      <div v-for="n in copies" :key="n" :style="{ width: size.widthMm + 'mm', height: size.heightMm + 'mm' }">
        <img
          :src="image"
          alt=""
          :style="{ width: pixels.w / pixels.dpmm + 'mm', height: pixels.h / pixels.dpmm + 'mm' }"
        />
      </div></div
  ></Teleport>
</template>
