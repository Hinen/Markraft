import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { files, type DocumentFile } from '../../src/files/fileService';
import { tabs, type EditorTab } from '../../src/tabs/tabStore';
import { snapshotWorkspace, type WorkspaceSnapshot } from '../../src/workspace/workspaceSession';

vi.mock('../../src/editors/EditorHost', () => ({
  EditorHost: ({ tab, visible }: { tab: EditorTab; visible: boolean }) =>
    createElement('section', { hidden: !visible, 'aria-label': tab.name }, tab.text),
}));

const cached: DocumentFile = {
  path: '/notes/cached.txt',
  name: 'cached.txt',
  text: 'previous document',
  encoding: 'UTF-8',
  lineEnding: 'LF',
  revision: 'v1',
};
const requested: DocumentFile = {
  ...cached,
  path: '/notes/requested.txt',
  name: 'requested.txt',
  text: 'double-clicked document',
};

let container: HTMLDivElement;
let root: Root;
let snapshot: WorkspaceSnapshot;

function clearTabs() {
  for (const tab of [...tabs.get().tabs]) tabs.close(tab.id);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('isTauri', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  tabs.open(cached);
  snapshot = snapshotWorkspace(0.5);
  clearTabs();
  mockWindows('main');
  mockIPC((command) => (command === 'load_workspace' ? snapshot : null), {
    shouldMockEvents: true,
  });
  vi.spyOn(files, 'read').mockResolvedValue(cached);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearTabs();
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

it('waits for the double-clicked file before displaying the restored workspace', async () => {
  let finish!: (docs: Awaited<ReturnType<typeof files.pending>>) => void;
  vi.spyOn(files, 'pending').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );

  await act(async () => root.render(createElement(App)));

  expect(files.pending).toHaveBeenCalledOnce();
  expect(tabs.get().tabs[0].name).toBe(cached.name);
  expect(container.querySelector('.editor-workspace')).toBeNull();
  expect(container.querySelector('[role="status"]')).not.toBeNull();

  await act(async () => finish([{ Ok: requested }]));

  expect(container.querySelector('.tab.active .tab-name')?.textContent).toBe(requested.name);
  expect(container.querySelector('section:not([hidden])')?.textContent).toBe(requested.text);
  expect(tabs.get().tabs.map((tab) => tab.name)).toEqual([cached.name, requested.name]);
});

it('selects an already restored file without duplicating it or losing unsaved edits', async () => {
  tabs.open(requested);
  const id = tabs.get().active!;
  tabs.edit(id, 'unsaved edits');
  tabs.open(cached);
  snapshot = snapshotWorkspace(0.5);
  clearTabs();
  vi.spyOn(files, 'read').mockImplementation(async (path) =>
    path === requested.path ? requested : cached,
  );
  vi.spyOn(files, 'pending').mockResolvedValue([{ Ok: requested }]);

  await act(async () => root.render(createElement(App)));

  expect(container.querySelector('.tab.active .tab-name')?.textContent).toBe(requested.name);
  expect(container.querySelector('section:not([hidden])')?.textContent).toBe('unsaved edits');
  expect(tabs.get().tabs.filter((tab) => tab.path === requested.path)).toHaveLength(1);
  expect(tabs.get().tabs.find((tab) => tab.id === id)?.dirty).toBe(true);
});

it('shows the restored document when launched without a file', async () => {
  vi.spyOn(files, 'pending').mockResolvedValue([]);

  await act(async () => root.render(createElement(App)));

  expect(container.querySelector('.tab.active .tab-name')?.textContent).toBe(cached.name);
  expect(container.querySelector('section:not([hidden])')?.textContent).toBe(cached.text);
});

it('shows file errors and finishes startup when the requested file cannot be read', async () => {
  vi.spyOn(files, 'pending').mockResolvedValue([{ Err: 'Cannot read requested.txt' }]);

  await act(async () => root.render(createElement(App)));

  expect(container.querySelector('.editor-workspace')).not.toBeNull();
  expect(container.textContent).toContain('Cannot read requested.txt');
});
