import assert from "node:assert/strict"
import {
  BrowserQueueError,
  createBrowserQueue,
  mergeBrowserArgs,
} from "../server/utils/browserQueue.ts"

async function testSerialConcurrency() {
  const queue = createBrowserQueue({
    maxConcurrency: 1,
    cooldownMs: 0,
    minAvailableMb: 0,
  })
  let running = 0
  let maxRunning = 0
  const order: string[] = []

  const runTask = (name: string, accountKey: string, delayMs: number) =>
    queue.withBrowserSlot({ label: name, accountKey }, async () => {
      running++
      maxRunning = Math.max(maxRunning, running)
      order.push(`start:${name}`)
      await new Promise(resolve => setTimeout(resolve, delayMs))
      order.push(`end:${name}`)
      running--
    })

  await Promise.all([
    runTask("t1", "u1", 25),
    runTask("t2", "u1", 15),
    runTask("t3", "u1", 10),
  ])

  assert.equal(maxRunning, 1, "并发上限应严格为 1")
  assert.deepEqual(order, [
    "start:t1", "end:t1",
    "start:t2", "end:t2",
    "start:t3", "end:t3",
  ])
}

async function testFairMultiAccountScheduling() {
  const queue = createBrowserQueue({
    maxConcurrency: 1,
    cooldownMs: 0,
    minAvailableMb: 0,
  })
  const served: string[] = []

  const firstLease = await queue.acquireBrowserSlot({ label: "a-1", accountKey: "alice" })
  served.push("alice:1")

  const pA2 = queue.withBrowserSlot({ label: "a-2", accountKey: "alice" }, async () => {
    served.push("alice:2")
  })
  const pA3 = queue.withBrowserSlot({ label: "a-3", accountKey: "alice" }, async () => {
    served.push("alice:3")
  })
  const pB1 = queue.withBrowserSlot({ label: "b-1", accountKey: "bob" }, async () => {
    served.push("bob:1")
  })

  assert.equal(queue.getBrowserQueueStats().queuedCount, 3)
  firstLease.release()

  await Promise.all([pA2, pA3, pB1])
  // alice:1 释放后，不同账号 bob:1 应优先于连续排队的 alice:2 执行
  assert.deepEqual(served, ["alice:1", "bob:1", "alice:2", "alice:3"])
}

async function testAbortAndTimeout() {
  const queue = createBrowserQueue({
    maxConcurrency: 1,
    cooldownMs: 0,
    minAvailableMb: 0,
  })
  const lease = await queue.acquireBrowserSlot({ label: "holder", accountKey: "u1" })

  const ac = new AbortController()
  const abortedPromise = queue.acquireBrowserSlot({
    label: "aborted",
    accountKey: "u2",
    signal: ac.signal,
  })
  ac.abort()
  await assert.rejects(abortedPromise, (err: unknown) =>
    err instanceof BrowserQueueError && err.code === "aborted")

  const timeoutPromise = queue.acquireBrowserSlot({
    label: "timed-out",
    accountKey: "u3",
    waitTimeoutMs: 30,
  })
  await assert.rejects(timeoutPromise, (err: unknown) =>
    err instanceof BrowserQueueError && err.code === "timeout")

  assert.equal(queue.getBrowserQueueStats().queuedCount, 0)
  lease.release()
}

async function testLowMemoryProtection() {
  let availableMb = 80
  const queue = createBrowserQueue({
    maxConcurrency: 1,
    cooldownMs: 0,
    minAvailableMb: 160,
    memoryRetryCount: 1,
    memoryRetryDelayMs: 10,
    readAvailableMemoryMb: () => availableMb,
  })

  await assert.rejects(
    queue.acquireBrowserSlot({ label: "low-mem", accountKey: "u1" }),
    (err: unknown) => err instanceof BrowserQueueError && err.code === "low_memory",
  )

  availableMb = 300
  const lease = await queue.acquireBrowserSlot({ label: "recovered", accountKey: "u1" })
  lease.release()
  assert.equal(queue.getBrowserQueueStats().activeCount, 0)
}

function testMergeBrowserArgs() {
  const args = mergeBrowserArgs(["--no-sandbox", "--disable-dev-shm-usage"])
  assert.equal(args.filter(a => a === "--disable-dev-shm-usage").length, 1)
  assert.ok(args.includes("--no-sandbox"))
  assert.ok(args.includes("--disable-gpu"))
  assert.ok(args.some(a => a.startsWith("--js-flags=--max-old-space-size=")))
}

async function main() {
  await testSerialConcurrency()
  await testFairMultiAccountScheduling()
  await testAbortAndTimeout()
  await testLowMemoryProtection()
  testMergeBrowserArgs()
  console.log("browserQueue tests passed")
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
