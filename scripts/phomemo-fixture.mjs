// Pass to Playwright addInitScript to exercise the Bluetooth picker and GATT writes.
export function installPhomemo() {
  window.packets = [];
  const writer = {
    async writeValueWithResponse(bytes) {
      if (window.failWrite && bytes.length > 10) throw Error("Transfer interrupted");
      window.packets.push([...bytes]);
    },
  };
  const service = { getCharacteristic: async (id) => (id === 0xff02 ? writer : null) };
  const server = { getPrimaryService: async (id) => (id === 0xff00 ? service : null) };
  Object.defineProperty(navigator, "bluetooth", {
    value: {
      async requestDevice({ filters, optionalServices }) {
        const name = window.model + "-1234";
        if (!filters.some((f) => name.startsWith(f.namePrefix)) || !optionalServices.includes(0xff00))
          throw Error("Printer excluded by picker");
        return Object.assign(new EventTarget(), {
          name,
          gatt: { connect: async () => server, disconnect() {} },
        });
      },
    },
  });
}
