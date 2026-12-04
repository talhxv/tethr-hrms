import 'reflect-metadata';
import 'dotenv/config';

import { NestFactory } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';

// One-off repair: candidates created by a public application submission were
// written with source='manual' because the projection did not pass a source.
// Only rows that actually have an application carrying a formSubmissionId are
// touched, so a genuinely hand-added candidate keeps its label. Idempotent.
//
//   npm run backfill:candidate-source -w @hrms/api

/* eslint-disable no-console -- a one-shot CLI script: stdout is the interface. */
const main = async (): Promise<void> => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const dataSource = app.get<DataSource>(getDataSourceToken());
    const updated = await dataSource.query(
      `update candidates c
          set source = 'form'
        where c.source = 'manual'
          and exists (
            select 1
              from applications a
             where a."candidateId" = c.id
               and a."organizationId" = c."organizationId"
               and a."formSubmissionId" is not null
          )
        returning c.id`,
    );
    console.log(
      `Updated ${Array.isArray(updated) ? updated.length : 0} candidate row(s) to 'form'.`,
    );
  } finally {
    await app.close();
  }
};

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
