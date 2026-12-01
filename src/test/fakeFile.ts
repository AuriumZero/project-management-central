import type { DataFileHandle } from '../lib/dataFile'

/** A file handle kept in memory, standing in for the File System Access API. */
export function fakeHandle(text = '', permission: PermissionState = 'granted', name = 'data.json') {
  const handle = {
    name,
    text,
    permission,
    writes: 0,
    failWith: '' as string,
    getFile: async () => ({ text: async () => handle.text, lastModified: Date.UTC(2026, 10, 30, 16, 12) }),
    createWritable: async () => {
      if (handle.failWith) throw new DOMException('no', handle.failWith)
      let next = ''
      return {
        write: async (data: string) => { next += data },
        close: async () => { handle.text = next; handle.writes++ },
      }
    },
    queryPermission: async () => handle.permission,
    requestPermission: async () => { handle.permission = 'granted'; return handle.permission },
  }
  return handle satisfies DataFileHandle
}
