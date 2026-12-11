import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { provideTenantScopedRepository } from '../../core/tenancy/tenant-repository.provider';
import { EmployeeDirectoryModule } from '../employee/employee-directory.module';
import { PositionModule } from '../position/position.module';

import { AssignmentRemovalConsumer } from './assignment-removal.consumer';
import { AssignmentService } from './assignment.service';
import { ASSIGNMENT_REPOSITORY } from './assignment.tokens';
import { Assignment } from './entities/assignment.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Assignment]), EmployeeDirectoryModule, PositionModule],
  providers: [
    AssignmentService,
    AssignmentRemovalConsumer,
    provideTenantScopedRepository(ASSIGNMENT_REPOSITORY, Assignment),
  ],
  exports: [AssignmentService],
})
export class AssignmentModule {}
