import { DT, type BattleResult, type RewardWeights } from "../sim";
import type { BattleJob, LiteConfig } from "../trainer";
import { armyWith, KINDS } from "../units";
import { MARKS_STRIDE, MAP_STRIDE, packBattle, packMap, packTables, readResult, startWorld, STATE_STRIDE, TABLES } from "./layout";
import { shaderSource } from "./shader";
import { MAP_READ, USAGE, type Gpu, type GpuBuffer, type GpuDevice } from "./webgpu";

/**
 * #470, the lite battles on the GPU: a batch of battles (a generation's, or its evaluation) played at once, one
 * workgroup each (`shader.ts`), STEPS_PER_DISPATCH steps per dispatch until the longest is over, then their results
 * read back, the same `BattleResult`s the CPU's battles give. Each battle starts as the simulator would start it
 * (`createWorld`), so the spawn, the map and the flow fields are the CPU's own.
 */

/** steps per dispatch: short enough that no dispatch holds the GPU long (a browser resets one that does) */
export const STEPS_PER_DISPATCH = 20;

export interface GpuEngine {
  /** what it runs on ("apple, metal-3"...) */
  label: string;
  play(config: LiteConfig, rewards: RewardWeights, jobs: BattleJob[]): Promise<BattleResult[]>;
  destroy(): void;
}

export async function createGpuEngine(gpu: Gpu): Promise<GpuEngine> {
  const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("No GPU adapter");
  const device: GpuDevice = await adapter.requestDevice({
    requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
  });
  const shader = device.createShaderModule({ code: shaderSource() });
  const info = await shader.getCompilationInfo?.();
  const errors = info?.messages.filter((message) => message.type === "error") ?? [];
  if (errors.length) throw new Error(`The battle shader doesn't compile: ${errors.map((error) => `line ${error.lineNum}: ${error.message}`).join("; ")}`);
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader, entryPoint: "main" } });
  const label = [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(", ") || "a GPU";
  let lost = false;
  void device.lost.then(() => {
    lost = true;
  });

  async function play(config: LiteConfig, rewards: RewardWeights, jobs: BattleJob[]): Promise<BattleResult[]> {
    if (jobs.length === 0) return [];
    if (lost) throw new Error("The GPU was lost");
    const worlds = jobs.map((job) => startWorld(config, rewards, job));
    // the maps (a pair's two battles share one), then the networks
    const mapIndex = new Map<number, number>();
    worlds.forEach((world) => {
      if (!mapIndex.has(world.map.seed)) mapIndex.set(world.map.seed, mapIndex.size);
    });
    const paramsAt: number[] = [];
    let size = TABLES + mapIndex.size * MAP_STRIDE;
    for (const job of jobs) {
      paramsAt.push(size);
      size += job.brains.reduce((sum, brain) => sum + brain.length, 0);
    }
    // self-play (#474): red's networks, once for all the battles that share them (a generation's do)
    const rivalsAt = new Map<Float32Array[], number>();
    for (const job of jobs) {
      if (!job.rivals || rivalsAt.has(job.rivals)) continue;
      rivalsAt.set(job.rivals, size);
      size += job.rivals.reduce((sum, brain) => sum + brain.length, 0);
    }
    const data = new Float32Array(size);
    data.set(packTables(armyWith(config.units)), 0);
    const packed = new Set<number>();
    worlds.forEach((world) => {
      const index = mapIndex.get(world.map.seed)!;
      if (packed.has(index)) return;
      packed.add(index);
      packMap(world.map, data, TABLES + index * MAP_STRIDE);
    });
    jobs.forEach((job, index) => {
      let at = paramsAt[index]!;
      for (const brain of job.brains) {
        data.set(brain, at);
        at += brain.length;
      }
    });
    for (const [rivals, start] of rivalsAt) {
      let at = start;
      for (const brain of rivals) {
        data.set(brain, at);
        at += brain.length;
      }
    }
    const state = new Float32Array(jobs.length * STATE_STRIDE);
    const marks = new Uint32Array(jobs.length * MARKS_STRIDE);
    worlds.forEach((world, index) => {
      // the commander's network: after the roster's and the reinforcements' (one per kind)
      const hasCommander = jobs[index]!.brains.length > world.roster.blue + KINDS.length;
      // red by networks when the job brings them (self-play's copy, or those the evaluation is against); else its rules
      const rivals = config.opponent === "none" ? null : jobs[index]!.rivals;
      packBattle(world, mapIndex.get(world.map.seed)!, paramsAt[index]!, hasCommander, state, index * STATE_STRIDE, marks, index * MARKS_STRIDE, jobs[index]!.seed, rivals ? rivalsAt.get(rivals)! : -1);
    });

    const buffers: GpuBuffer[] = [];
    const buffer = (bytes: number, usage: number) => {
      const made = device.createBuffer({ size: Math.max(16, Math.ceil(bytes / 4) * 4), usage });
      buffers.push(made);
      return made;
    };
    try {
      const uniform = buffer(16, USAGE.UNIFORM | USAGE.COPY_DST);
      const dataBuffer = buffer(data.byteLength, USAGE.STORAGE | USAGE.COPY_DST);
      const stateBuffer = buffer(state.byteLength, USAGE.STORAGE | USAGE.COPY_SRC | USAGE.COPY_DST);
      const marksBuffer = buffer(marks.byteLength, USAGE.STORAGE | USAGE.COPY_DST);
      const readback = buffer(state.byteLength, USAGE.MAP_READ | USAGE.COPY_DST);
      device.queue.writeBuffer(dataBuffer, 0, data);
      device.queue.writeBuffer(stateBuffer, 0, state);
      device.queue.writeBuffer(marksBuffer, 0, marks);
      device.queue.writeBuffer(uniform, 0, new Uint32Array([jobs.length, config.hidden, STEPS_PER_DISPATCH, TABLES]));
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          { binding: 1, resource: { buffer: dataBuffer } },
          { binding: 2, resource: { buffer: stateBuffer } },
          { binding: 3, resource: { buffer: marksBuffer } },
        ],
      });
      const steps = Math.ceil(Math.max(...worlds.map((world) => world.duration)) / DT) + 1;
      const dispatches = Math.ceil(steps / STEPS_PER_DISPATCH);
      for (let dispatch = 0; dispatch < dispatches; dispatch += 1) {
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(jobs.length);
        pass.end();
        if (dispatch === dispatches - 1) encoder.copyBufferToBuffer(stateBuffer, 0, readback, 0, state.byteLength);
        device.queue.submit([encoder.finish()]);
      }
      await readback.mapAsync(MAP_READ);
      const out = new Float32Array(readback.getMappedRange().slice(0));
      readback.unmap();
      if (lost) throw new Error("The GPU was lost");
      return jobs.map((_, index) => readResult(out, index * STATE_STRIDE));
    } finally {
      for (const made of buffers) made.destroy();
    }
  }

  return {
    label,
    play,
    destroy: () => device.destroy(),
  };
}
