import {
  type CanonicalBusinessContext,
  type IntentUnderstanding,
  type TaskDefinition,
  CyclicDependencyError,
  InvalidTaskGraphError,
} from './types.js';
import type { ISpecialist } from './specialists/specialist.interface.js';

export class TaskPlannerService {
  /**
   * Validates task definitions and verifies the absence of cycles.
   * Throws InvalidTaskGraphError or CyclicDependencyError if invalid.
   */
  public validateGraph(tasks: TaskDefinition[]): void {
    const taskIds = new Set<string>();

    for (const task of tasks) {
      if (!task.taskId || !task.specialistName) {
        throw new InvalidTaskGraphError(`Task definition missing taskId or specialistName: ${JSON.stringify(task)}`);
      }
      if (taskIds.has(task.taskId)) {
        throw new InvalidTaskGraphError(`Duplicate taskId detected in graph: ${task.taskId}`);
      }
      taskIds.add(task.taskId);
    }

    // Verify all prerequisites exist in the graph
    for (const task of tasks) {
      for (const prereq of task.prerequisites) {
        if (!taskIds.has(prereq)) {
          throw new InvalidTaskGraphError(
            `Prerequisite '${prereq}' required by '${task.taskId}' does not exist in the task graph.`
          );
        }
      }
    }

    // Detect cycles via DFS
    const cycle = this.findCycle(tasks);
    if (cycle) {
      throw new CyclicDependencyError(cycle);
    }
  }

  /**
   * Finds a cycle in the task graph using 3-color DFS.
   * Returns the cycle path if found, or null if acyclic.
   */
  public findCycle(tasks: TaskDefinition[]): string[] | null {
    const adj = new Map<string, string[]>();
    for (const t of tasks) {
      adj.set(t.taskId, [...t.prerequisites]);
    }

    const state = new Map<string, 'unvisited' | 'visiting' | 'visited'>();
    const parent = new Map<string, string>();
    for (const t of tasks) state.set(t.taskId, 'unvisited');

    for (const t of tasks) {
      if (state.get(t.taskId) === 'unvisited') {
        const cycle = this.dfsCycle(t.taskId, adj, state, parent);
        if (cycle) return cycle;
      }
    }
    return null;
  }

  private dfsCycle(
    u: string,
    adj: Map<string, string[]>,
    state: Map<string, 'unvisited' | 'visiting' | 'visited'>,
    parent: Map<string, string>
  ): string[] | null {
    state.set(u, 'visiting');

    for (const v of adj.get(u) || []) {
      if (state.get(v) === 'visiting') {
        // Cycle found: reconstruct path from u back to v
        const cycle = [v, u];
        let curr = u;
        while (curr !== v && parent.has(curr)) {
          curr = parent.get(curr)!;
          if (curr !== v) cycle.push(curr);
        }
        cycle.push(v);
        return cycle.reverse();
      }
      if (state.get(v) === 'unvisited') {
        parent.set(v, u);
        const res = this.dfsCycle(v, adj, state, parent);
        if (res) return res;
      }
    }

    state.set(u, 'visited');
    return null;
  }

  /**
   * Plans the dependency graph (DAG) of specialist tasks based on intent and available context.
   * Enforces that independent tasks run in parallel in topological tiers.
   */
  public planTaskGraph(
    context: CanonicalBusinessContext,
    intent: IntentUnderstanding,
    registeredSpecialists: ISpecialist[]
  ): {
    tasks: TaskDefinition[];
    executionTiers: TaskDefinition[][];
    totalEstimatedCostMinorUnits: number;
  } {
    // 1. Filter specialists relevant to intent and enabled capabilities
    const selectedSpecialists = registeredSpecialists.filter((spec) => {
      // Basic core analysts always run to provide grounding
      if (['BusinessAnalyst', 'CustomerAudienceAnalyst', 'CommerceAnalyst', 'RiskPolicyAnalyst'].includes(spec.specialistName)) {
        return true;
      }
      // Capability-specific filtering
      if (spec.specialistName === 'PricingPackagingAnalyst') {
        return context.enabledCapabilities.includes('pricing_intelligence') || intent.objective.includes('pricing');
      }
      return true;
    });

    // 2. Build task definitions with explicit prerequisite links
    const tasks: TaskDefinition[] = selectedSpecialists.map((spec) => {
      // Intersect default prerequisites with selected specialists
      const validPrereqs = spec.defaultPrerequisites.filter((p) =>
        selectedSpecialists.some((s) => s.specialistName === p)
      );

      return {
        taskId: `task_${spec.specialistName}`,
        specialistName: spec.specialistName,
        layer: spec.layer,
        prerequisites: validPrereqs.map((p) => `task_${p}`),
        inputs: {
          organizationId: context.organizationId,
          objective: intent.objective,
          contextVersion: context.version,
        },
        contextVersion: context.version,
        timeoutMs: 15000,
        retryPolicy: { maxAttempts: 2, backoffMs: 200 },
        estimatedCostMinorUnits: 150, // Approx ₹1.50 per specialist execution
      };
    });

    // 3. Validate graph before execution
    this.validateGraph(tasks);

    // 4. Compute topological execution tiers (Kahn's algorithm / dependency level)
    const executionTiers = this.computeExecutionTiers(tasks);
    const totalCost = tasks.reduce((sum, t) => sum + t.estimatedCostMinorUnits, 0);

    return {
      tasks,
      executionTiers,
      totalEstimatedCostMinorUnits: totalCost,
    };
  }

  /**
   * Computes parallel execution tiers where tasks in Tier 0 have no prerequisites,
   * tasks in Tier 1 only depend on Tier 0, etc.
   */
  public computeExecutionTiers(tasks: TaskDefinition[]): TaskDefinition[][] {
    this.validateGraph(tasks);

    const taskMap = new Map<string, TaskDefinition>(tasks.map((t) => [t.taskId, t]));
    const remainingTasks = new Set<string>(tasks.map((t) => t.taskId));
    const completedTasks = new Set<string>();
    const tiers: TaskDefinition[][] = [];

    while (remainingTasks.size > 0) {
      const currentTier: TaskDefinition[] = [];

      for (const taskId of remainingTasks) {
        const task = taskMap.get(taskId)!;
        const allPrereqsMet = task.prerequisites.every((prereqId) => completedTasks.has(prereqId));

        if (allPrereqsMet) {
          currentTier.push(task);
        }
      }

      if (currentTier.length === 0) {
        const cycle = this.findCycle(Array.from(remainingTasks).map((id) => taskMap.get(id)!));
        throw new CyclicDependencyError(cycle || Array.from(remainingTasks));
      }

      for (const t of currentTier) {
        remainingTasks.delete(t.taskId);
        completedTasks.add(t.taskId);
      }

      tiers.push(currentTier);
    }

    return tiers;
  }
}

export const taskPlannerService = new TaskPlannerService();
