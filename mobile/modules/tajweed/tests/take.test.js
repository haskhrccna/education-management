const React = require('react');
const { create, act } = require('react-test-renderer');
const { EventEmitter } = require('node:events');

global.IS_REACT_ACT_ENVIRONMENT = true;
const events = new EventEmitter();
const mockNative = {
  isSupported: jest.fn(() => true),
  prepare: jest.fn(async () => ({ backend: 'cpu' })),
  startTake: jest.fn(async () => {}),
  finishTake: jest.fn(async () => ({ text: 'final' })),
  cancelTake: jest.fn(async () => {}),
  addListener(name, listener) {
    events.on(name, listener);
    return { remove: () => events.off(name, listener) };
  },
};
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => mockNative }));
const { useRecitationTake, startTake } = require('../src');

async function mount(consent = true) {
  const screen = {};
  function Screen() {
    screen.take = useRecitationTake({ sharingConsentConfirmed: consent }, { key: 'runtime' });
    return null;
  }
  await act(async () => {
    screen.root = create(React.createElement(Screen));
  });
  screen.unmount = () => act(async () => screen.root.unmount());
  return screen;
}

beforeEach(() => jest.clearAllMocks());

test('consent is required before preparing the hook or opening the microphone', async () => {
  const screen = await mount(false);
  await screen.take.start();
  expect(screen.take.available).toBe(false);
  await expect(startTake()).rejects.toMatchObject({ code: 'consent_required' });
  expect(mockNative.prepare).not.toHaveBeenCalled();
  expect(mockNative.startTake).not.toHaveBeenCalled();
  await screen.unmount();
});

test('only the owner receives chunks and collects a simultaneous stop and end once', async () => {
  const owner = await mount();
  const idle = await mount();
  expect(mockNative.prepare).toHaveBeenCalledWith('runtime', null);
  await act(owner.take.start);
  const [takeId] = mockNative.startTake.mock.calls[0];
  await act(async () => {
    events.emit('onChunk', { takeId, chunk: { decoded: { text: 'live' } } });
  });
  expect(owner.take.heard.text).toBe('live');
  expect(idle.take.heard).toBeNull();
  await idle.unmount();
  expect(mockNative.cancelTake).not.toHaveBeenCalled();
  await act(async () => {
    events.emit('onTakeEvent', { takeId, event: { type: 'ended', reason: 'silence' } });
    await owner.take.stop();
  });
  expect(mockNative.finishTake).toHaveBeenCalledTimes(1);
  expect(owner.take.heard.text).toBe('final');
  await act(owner.take.start);
  await act(async () => {
    events.emit('onChunk', { takeId, chunk: { decoded: { text: 'stale' } } });
  });
  expect(owner.take.heard).toBeNull();
  await owner.unmount();
  expect(mockNative.cancelTake).toHaveBeenCalledWith(mockNative.startTake.mock.calls[1][0]);
});

test('a start resolving after unmount is cancelled by its original ID', async () => {
  let release;
  mockNative.startTake.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const owner = await mount();
  let opening;
  await act(async () => {
    opening = owner.take.start();
  });
  await owner.unmount();
  release();
  await opening;
  await owner.take.start();
  expect(mockNative.startTake).toHaveBeenCalledTimes(1);
  expect(mockNative.cancelTake).toHaveBeenLastCalledWith(mockNative.startTake.mock.calls[0][0]);
  expect(events.listenerCount('onChunk')).toBe(0);
});
