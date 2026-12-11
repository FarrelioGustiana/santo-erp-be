import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { PHOTO_DISK, photoDisk } from '../../config/storage.config.js';
import { ProductImagesController } from './productImages.controller.js';
import { ProductImagesService } from './productImages.service.js';
import {
  PerUserThrottlerGuard,
  UPLOAD_LINKS_PER_HOUR,
} from './productImages.throttle.js';

@Module({
  // Upload links only (PerUserThrottlerGuard on that route), counted per account.
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60 * 60_000, limit: UPLOAD_LINKS_PER_HOUR }],
    }),
  ],
  controllers: [ProductImagesController],
  providers: [
    // Tests replace this provider with an InMemoryDisk.
    { provide: PHOTO_DISK, inject: [ConfigService], useFactory: photoDisk },
    ProductImagesService,
    PerUserThrottlerGuard,
  ],
  exports: [ProductImagesService],
})
export class ProductImagesModule {}
