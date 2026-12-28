import { Controller, DefaultValuePipe, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiPaginatedResponse } from '../../../common/decorators/api-paginated-response.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import type { Paginated } from '../../../common/dto/pagination.dto';
import { PublicPropertyDto } from '../property.dto';
import { VirtualToursService, type VirtualTourDto } from '../tours/virtual-tours.service';
import { CatalogQueryDto } from './catalog-query.dto';
import { CatalogService, type CatalogMapPointDto } from './catalog.service';

@ApiTags('catalog')
@Public()
@Controller('properties')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly tours: VirtualToursService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Catálogo público con filtros, orden y paginación.' })
  @ApiPaginatedResponse(PublicPropertyDto)
  search(@Query() query: CatalogQueryDto): Promise<Paginated<PublicPropertyDto>> {
    return this.catalog.search(query);
  }

  @Get('map-points')
  @ApiOperation({ summary: 'Marcadores ligeros de todos los resultados filtrados (máx. 1000), en el orden del listado.' })
  mapPoints(@Query() query: CatalogQueryDto): Promise<{ items: CatalogMapPointDto[]; total: number; truncated: boolean }> {
    return this.catalog.mapPoints(query);
  }

  @Get('facets')
  @ApiOperation({ summary: 'Ciudades, barrios y comodidades disponibles en el catálogo publicado.' })
  facets(): Promise<{ cities: string[]; neighborhoods: string[]; amenities: string[] }> {
    return this.catalog.facets();
  }

  @Get('amenities')
  @ApiOperation({ summary: 'Comodidades disponibles en el catálogo publicado.' })
  amenities(): Promise<string[]> {
    return this.catalog.amenities();
  }

  @Get(':slug')
  @ApiOperation({ summary: 'Ficha de una propiedad publicada (por slug o id).' })
  @ApiOkResponse({ type: PublicPropertyDto })
  @ApiNotFoundResponse({ description: 'No existe o no está publicada.' })
  findOne(@Param('slug') slug: string): Promise<PublicPropertyDto> {
    return this.catalog.findBySlug(slug);
  }

  @Get(':slug/related')
  @ApiOperation({ summary: 'Propiedades de la misma ciudad o del mismo tipo, destacadas primero.' })
  @ApiOkResponse({ type: [PublicPropertyDto] })
  related(
    @Param('slug') slug: string,
    @Query('limit', new DefaultValuePipe(3), ParseIntPipe) limit: number,
  ): Promise<PublicPropertyDto[]> {
    return this.catalog.related(slug, Math.min(Math.max(limit, 1), 12));
  }

  @Get(':slug/tour')
  @ApiOperation({ summary: 'Recorrido virtual 360° de una propiedad publicada.' })
  tour(@Param('slug') slug: string): Promise<VirtualTourDto> {
    return this.tours.findPublic(slug);
  }
}
