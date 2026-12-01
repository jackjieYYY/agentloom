import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../database/client.js';
import { projects } from '../../database/schema.js';
import { AppError } from '../../runtime/app-error.js';
import { paginationQuery } from '../../runtime/pagination.js';

const projectBody = z.strictObject({ name: z.string().regex(/\S/) });
const projectParams = z.strictObject({ projectId: z.uuid() });
const projectFields = {
  projectId: projects.id,
  name: projects.name,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
};

const projectRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  app.addHook('onRequest', app.authenticate);

  app.post('/', async (request, reply) => {
    const { name } = projectBody.parse(request.body);
    const [project] = await database.db
      .insert(projects)
      .values({ id: randomUUID(), userId: request.identity.userId, name })
      .returning(projectFields);
    return reply.code(201).send(project);
  });

  app.get('/', async (request) => {
    const { cursor, limit } = paginationQuery.parse(request.query);
    const owner = eq(projects.userId, request.identity.userId);
    const cursorRow = cursor
      ? database.db
          .select({ createdAt: projects.createdAt, id: projects.id })
          .from(projects)
          .where(and(owner, eq(projects.id, cursor)))
      : undefined;
    if (cursorRow && !(await cursorRow).length)
      throw new AppError(404, 'Not found');

    const rows = await database.db
      .select(projectFields)
      .from(projects)
      .where(
        and(
          owner,
          // Compare in PostgreSQL to preserve timestamp microseconds.
          cursorRow
            ? sql`(${projects.createdAt}, ${projects.id}) < ${cursorRow}`
            : undefined,
        ),
      )
      .orderBy(desc(projects.createdAt), desc(projects.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: rows.length > limit ? items.at(-1)!.projectId : null,
    };
  });

  app.patch('/:projectId', async (request) => {
    const { projectId } = projectParams.parse(request.params);
    const { name } = projectBody.parse(request.body);
    const [project] = await database.db
      .update(projects)
      .set({ name, updatedAt: sql`now()` })
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.userId, request.identity.userId),
        ),
      )
      .returning(projectFields);
    if (!project) throw new AppError(404, 'Not found');
    return project;
  });
};
export default projectRoutes;
