import * as React from 'react';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { RoomContext } from '../src/context';
import { Chat, useChat } from '../src/prefabs/Chat';
import { PreJoin } from '../src/prefabs/PreJoin';
import { Track, RoomEvent, createLocalTracks } from '@dtelecom/livekit-client';
import type { Room, LocalTrack } from '@dtelecom/livekit-client';

vi.mock('@dtelecom/livekit-client', async () => {
  const rtc = await vi.importActual<typeof import('@dtelecom/livekit-client')>(
    '@dtelecom/livekit-client',
  );
  return {
    ...rtc,
    createLocalTracks: vi.fn(),
    facingModeFromLocalTrack: () => ({ facingMode: 'user' }),
  };
});

// Exercise the real chat and preview lifecycles without device discovery or a live room.
vi.mock('../src/prefabs/MediaDeviceMenu', () => ({ MediaDeviceMenu: () => null }));
vi.mock('../src/components/controls/TrackToggle', () => ({ TrackToggle: () => null }));
vi.mock('../src/components/LanguageSelect', () => ({ LanguageSelect: () => null }));
vi.mock('../src/components/Loader/Loader', () => ({ Loader: () => null }));
vi.mock('../src/assets/images', () => ({ ParticipantPlaceholder: () => null }));
vi.mock('../src/assets/icons', () => ({ UsernameInputIcon: () => null }));
vi.mock('../src/hooks', () => ({ useMediaDevices: () => [] }));
vi.mock('../src/components/ChatEntry', () => ({
  ChatEntry: ({ entry }: { entry: { message: string } }) => <li>{entry.message}</li>,
}));
vi.mock('../src/components/ChatTypeSwitch', () => ({ ChatTypeSwitch: () => null }));
vi.mock('../src/utils', () => ({ cloneSingleChild: React.cloneElement }));

const capture = vi.mocked(createLocalTracks);
const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const track = (kind: Track.Kind) => ({
  kind,
  stop: vi.fn(),
  attach: vi.fn(),
  detach: vi.fn(),
  unmute: vi.fn(),
});
function pair() {
  const video = track(Track.Kind.Video),
    audio = track(Track.Kind.Audio);
  return { video, audio, tracks: [video, audio] as unknown as LocalTrack[] };
}
function roomDouble() {
  const publishData = vi.fn().mockResolvedValue(undefined);
  const emitter = Object.assign(new EventEmitter(), {
    localParticipant: { identity: 'me', publishData },
  });
  return {
    room: emitter as unknown as Room,
    publishData,
    listeners: () => emitter.listenerCount(RoomEvent.DataReceived),
  };
}
const scrollIntoView = HTMLElement.prototype.scrollIntoView;
const scrollTo = HTMLElement.prototype.scrollTo;
beforeEach(() => {
  capture.mockReset();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  HTMLElement.prototype.scrollTo = scrollTo;
});

test('Chat preserves drafts, routes sends and subscribes only for internal chat', async () => {
  const first = roomDouble(),
    second = roomDouble();
  const external = {
    chatMessages: [],
    transcriptions: [],
    isSending: false,
    send: vi.fn().mockResolvedValue(undefined),
  };
  const ui = (room: Room, supplied: boolean) => (
    <RoomContext.Provider value={room}>
      <Chat chatContext={supplied ? external : undefined} />
    </RoomContext.Provider>
  );
  const view = render(ui(first.room, true));
  const input = view.getByRole('textbox') as HTMLInputElement;
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  const submit = async () => {
    fireEvent.submit(input.form!);
    await flush();
  };
  expect(first.listeners()).toBe(0);
  type('draft');
  view.rerender(ui(first.room, false));
  view.rerender(ui(first.room, false));
  expect(first.listeners()).toBe(2);
  expect(view.getByRole('textbox')).toBe(input);
  expect(input.value).toBe('draft');
  await submit();
  expect(first.publishData).toHaveBeenCalledTimes(1);
  expect(view.getByText('draft')).toBeTruthy();
  type('external');
  view.rerender(ui(first.room, true));
  expect(first.listeners()).toBe(0);
  expect(view.queryByText('draft')).toBeNull();
  await submit();
  expect(external.send).toHaveBeenCalledWith('external');
  expect(first.publishData).toHaveBeenCalledTimes(1);
  view.rerender(ui(first.room, false));
  expect(first.listeners()).toBe(2);
  expect(view.queryByText('draft')).toBeNull();
  type('first room');
  await submit();
  expect(view.getByText('first room')).toBeTruthy();
  view.rerender(ui(second.room, false));
  expect(first.listeners()).toBe(0);
  expect(second.listeners()).toBe(2);
  expect(view.queryByText('first room')).toBeNull();
  type('second room');
  await submit();
  expect(second.publishData).toHaveBeenCalledTimes(1);
  expect(external.send).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(second.listeners()).toBe(0);
});

test('useChat keeps its public send and transcription behavior in StrictMode', async () => {
  const { room, listeners, publishData } = roomDouble();
  const { result, unmount } = renderHook(() => useChat(), {
    wrapper: ({ children }) => (
      <React.StrictMode>
        <RoomContext.Provider value={room}>{children}</RoomContext.Provider>
      </React.StrictMode>
    ),
  });
  expect(listeners()).toBe(2);
  await act(async () => {
    await result.current.send!('hello');
    await result.current.sendTranscription!('spoken', 'en');
  });
  expect(publishData).toHaveBeenCalledTimes(2);
  expect(result.current.chatMessages.map((m) => m.message)).toEqual(['hello']);
  expect(result.current.transcriptions.map((m) => m.transcription)).toEqual(['spoken']);
  expect(result.current.isSending).toBe(false);
  unmount();
  expect(listeners()).toBe(0);
});

test('PreJoin keeps the form and uses only fresh tracks after enabling preview again', async () => {
  const first = pair(),
    second = pair(),
    onSubmit = vi.fn();
  capture.mockResolvedValueOnce(first.tracks).mockResolvedValueOnce(second.tracks);
  const ui = (disabled: boolean) => (
    <PreJoin
      disableVideo={disabled}
      onSubmit={onSubmit}
      defaults={{ audioDeviceId: 'mic', videoDeviceId: 'cam' }}
    />
  );
  const view = render(ui(true));
  view.rerender(ui(true));
  await flush();
  expect(capture).not.toHaveBeenCalled();
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Em' } });
  view.rerender(ui(false));
  await flush();
  view.rerender(ui(false));
  await flush();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledWith({ audio: { deviceId: 'mic' }, video: { deviceId: 'cam' } });
  expect(first.video.attach).toHaveBeenCalledTimes(1);
  view.rerender(ui(true));
  await flush();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(first.video.detach).toHaveBeenCalledTimes(1);
  expect(first.video.stop).toHaveBeenCalledTimes(1);
  expect(first.audio.stop).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('video')).toBeNull();
  view.rerender(ui(false));
  await flush();
  expect(first.video.attach).toHaveBeenCalledTimes(1);
  expect(second.video.attach).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledTimes(2);
  expect(view.getByRole('textbox')).toBe(input);
  fireEvent.click(view.getByRole('button', { name: 'Join Room' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ username: 'Em', audioDeviceId: 'mic', videoDeviceId: 'cam' }),
  );
  view.unmount();
  expect(second.video.detach).toHaveBeenCalledTimes(1);
  expect(second.video.stop).toHaveBeenCalledTimes(1);
  expect(second.audio.stop).toHaveBeenCalledTimes(1);
});

for (const action of ['disable', 'unmount', 'cancel queued request']) {
  test('PreJoin stops late tracks without attaching after ' + action, async () => {
    const late = pair();
    let finish!: (tracks: LocalTrack[]) => void;
    capture.mockImplementationOnce(
      () =>
        new Promise<LocalTrack[]>((resolve) => {
          finish = resolve;
        }),
    );
    const ui = (disabled: boolean) => <PreJoin disableVideo={disabled} />;
    const view = render(ui(false));
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    if (action === 'unmount') view.unmount();
    else {
      view.rerender(ui(true));
      if (action === 'cancel queued request') {
        view.rerender(ui(false));
        view.rerender(ui(true));
      }
    }
    await act(async () => {
      finish(late.tracks);
    });
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(late.video.stop).toHaveBeenCalledTimes(1);
    expect(late.audio.stop).toHaveBeenCalledTimes(1);
    expect(late.video.attach).not.toHaveBeenCalled();
    if (action !== 'unmount') expect(view.getByRole('textbox')).toBeTruthy();
  });
}
