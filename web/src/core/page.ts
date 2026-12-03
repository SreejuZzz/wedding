/** The page's two moments: `ready` when the paper starts to open (the names rise), `shown` when the loader is gone. */
function moment(): { promise: Promise<void>; resolve: () => void; done: boolean } {
  let resolve!: () => void;
  const m = { promise: new Promise<void>((r) => (resolve = r)), resolve: () => {}, done: false };
  m.resolve = () => {
    m.done = true;
    resolve();
  };
  return m;
}

export const Page = {
  ready: moment(),
  shown: moment(),
};
