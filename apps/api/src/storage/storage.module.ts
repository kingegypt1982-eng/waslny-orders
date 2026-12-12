import { Global, Module } from '@nestjs/common';
import { OrderProofStorageService } from './order-proof-storage.service';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [StorageService, OrderProofStorageService],
  exports: [StorageService, OrderProofStorageService],
})
export class StorageModule {}
