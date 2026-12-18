import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { SyncFavoritesDto } from './favorites.dto';
import { FavoritesService, type FavoritesDto } from './favorites.service';
import { ParsePropertyIdPipe } from '../../common/pipes/parse-property-id.pipe';

@ApiTags('favorites')
@ApiBearerAuth()
@Controller('me/favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<FavoritesDto> {
    return this.favorites.list(user.id);
  }

  @Post('sync')
  @ApiOperation({ summary: 'Fusiona los favoritos guardados en localStorage tras el login.' })
  sync(@CurrentUser() user: AuthenticatedUser, @Body() dto: SyncFavoritesDto): Promise<FavoritesDto> {
    return this.favorites.sync(user.id, dto.propertyIds);
  }

  @Put(':propertyId')
  add(@CurrentUser() user: AuthenticatedUser, @Param('propertyId', ParsePropertyIdPipe) propertyId: string): Promise<FavoritesDto> {
    return this.favorites.add(user.id, propertyId);
  }

  @Delete(':propertyId')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('propertyId', ParsePropertyIdPipe) propertyId: string): Promise<FavoritesDto> {
    return this.favorites.remove(user.id, propertyId);
  }
}
